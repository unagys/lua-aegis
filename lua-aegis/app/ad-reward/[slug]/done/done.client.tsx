'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Modal as HuiModal, useOverlayState }                     from '@hui-component/modal'
import { Button }                                                  from '@hui-component/button'
import { CircleCheckBig }                                          from '@/components/animate-ui/icons/circle-check-big'
import { decrypt_bootstrap }                                       from '@/lib/bootstrap_crypto'
import * as rw                                                     from '@/lib/reward_wire'

// - public /done page — modal-style finish flow. visitor lands here via ?ct=<click_token> after  - \\
// - completing the ad chain. flow:                                                                  - \\
// -   1. ?ct missing  → "session token missing" state, no action available.                          - \\
// -   2. /b call to fetch session credentials (session_token + session_key).                          - \\
// -   3. Turnstile gate (when NEXT_PUBLIC_TURNSTILE_SITE_KEY is set) — visitor solves captcha first.   - \\
// -   4. POST /f with the click_token wrapped in AES-GCM + captcha token in X-Aegis-Turnstile header.  - \\
// -   5. on success → render the issued key with a Copy button + countdown.                             - \\
// - layout mirrors RewardsBetaInfoModal: HuiModal direct, liquid-glass-border dialog, frosted close     - \\
// - button, animated CircleCheckBig icon where the banner image would sit.                               - \\

interface api_envelope<T> {
  success: boolean
  data   ?: T
  error  ?: string
}

interface finish_data {
  script_key: string
  expires_at: number  // - unix seconds - \\
}

// - /b response data is `{ [daily_name('d')]: blob }` — outer JSON key rotates every UTC day. - \\
type bootstrap_envelope = Record<string, string>

interface bootstrap_secret {
  reward_name      : string
  project_name     : string
  total_checkpoints: number
  require_dc_oauth2: boolean
  fingerprinting   : boolean
  block_incognito  : boolean
  allow_extend     : boolean
  reward_duration_s: number
  discord_user     : { id: string; username: string; avatar: string | null } | null
  session_token    : string
  session_key_b64  : string
}

type phase =
  | 'no_token'   // - ?ct missing                                                  - \\
  | 'loading'    // - /b in flight, getting session credentials                     - \\
  | 'verify'     // - waiting for Turnstile, or no captcha configured               - \\
  | 'issuing'    // - POST /f in flight                                              - \\
  | 'success'    // - key issued                                                      - \\
  | 'error'      // - /b or /f returned an error                                       - \\

const __sitekey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? '').trim()

function fmt_remaining(seconds: number): string {

  if (seconds <= 0) return 'Expired'
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`

}

export default function RewardDoneClient({ slug, slug_token }: { slug: string; slug_token: string }) {

  // - `slug` is for the human-friendly /ad-reward/<slug> redirect after Done; `slug_token` is the - \\
  // - opaque 32-hex used in every reward API call so the network tab stays opaque.                 - \\
  const state    = useOverlayState()

  const [key,         set_key]         = useState<finish_data | null>(null)
  const [err,         set_err]         = useState<string | null>(null)
  const [phase_state, set_phase_state] = useState<phase>('loading')
  const [copied,      set_copied]      = useState(false)
  const [now_s,       set_now_s]       = useState(() => Math.floor(Date.now() / 1000))
  // - session credentials minted by /b. needed for the encrypted POST /f.    - \\
  const [session, set_session] = useState<{ session_token: string; session_key: Uint8Array } | null>(null)

  const [turnstile_token, set_turnstile_token] = useState<string | null>(null)
  const turnstile_widget_ref   = useRef<HTMLDivElement | null>(null)
  const turnstile_rendered_ref = useRef<boolean>(false)

  const click_token = useMemo(() => {
    if (typeof window === 'undefined') return ''
    return new URLSearchParams(window.location.search).get('ct') ?? ''
  }, [])

  // - open the modal on mount, decide initial phase based on token presence. - \\
  useEffect(() => {

    state.open()
    if (!click_token) {
      set_phase_state('no_token')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [click_token])

  // - countdown ticker - \\
  useEffect(() => {

    const i = setInterval(() => set_now_s(Math.floor(Date.now() / 1000)), 1000)
    return () => clearInterval(i)

  }, [])

  // - bootstrap fetch on mount when ct is present. fetches /b, decrypts the envelope to extract    - \\
  // - session credentials, then transitions phase: 'verify' if a captcha is configured, otherwise   - \\
  // - 'issuing' (and do_finish auto-fires through a second effect). failures land in 'error'.       - \\
  useEffect(() => {

    if (!click_token)              return
    if (phase_state !== 'loading') return
    let cancelled = false

    ;(async () => {
      try {
        const res = await fetch(`/api/v3/r/${slug_token}/b`, { credentials: 'same-origin', signal: AbortSignal.timeout(15000) })
        if (!res.ok) {
          if (!cancelled) {
            set_err('Unable to verify reward')
            set_phase_state('error')
          }
          return
        }
        const json = await res.json() as bootstrap_envelope
        // - decode tolerantly across ±1 UTC day (server day may differ from this browser's day). - \\
        const blob = rw.read_daily_field(json, 'd')
        if (typeof blob !== 'string') {
          if (!cancelled) {
            set_err('Unable to verify reward')
            set_phase_state('error')
          }
          return
        }
        const pol = await decrypt_bootstrap<bootstrap_secret>(blob)
        if (cancelled) return
        const session_key = rw.decode_session_key(pol.session_key_b64)
        set_session({ session_token: pol.session_token, session_key })
        set_phase_state('verify')
      } catch {
        if (!cancelled) {
          set_err('Unable to reach the server')
          set_phase_state('error')
        }
      }
    })()

    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [click_token, phase_state])

  // - actually POST /f. fires after Turnstile is solved + Continue clicked, OR immediately when no - \\
  // - sitekey is configured (dev / no-captcha setup). encrypts the click_token via rw, attaches    - \\
  // - captcha token as a plaintext X-Aegis-Turnstile header (server reads it before decrypting).   - \\
  const do_finish = useCallback(async (captcha_token: string | null) => {

    if (!click_token) return
    if (!session) {
      set_err('Session not initialised')
      set_phase_state('error')
      return
    }
    set_phase_state('issuing')
    set_err(null)

    try {
      const env_payload = rw.encrypt_payload({ click_token }, session.session_key, rw.TAG_F)
      const f_st = rw.daily_name('st')
      const f_b  = rw.daily_name('b')
      const f_n  = rw.daily_name('n')
      const headers: HeadersInit = { 'content-type': 'application/json' }
      if (captcha_token) headers['x-aegis-turnstile'] = captcha_token

      const res = await fetch(`/api/v3/r/${slug_token}/f`, {
        method     : 'POST',
        credentials: 'same-origin',
        headers,
        body       : JSON.stringify({ [f_st]: session.session_token, [f_b]: env_payload.b, [f_n]: env_payload.n }),
        signal     : AbortSignal.timeout(15000),   // - stalled origin → recoverable error, not a stuck spinner; /finish is idempotent - \\
      })
      const raw = await res.json() as Record<string, string>
      // - decode tolerantly across ±1 UTC day (server day may differ from this browser's day). - \\
      const r_b = rw.read_daily_field(raw, 'b')
      const r_n = rw.read_daily_field(raw, 'n')
      if (typeof r_b !== 'string' || typeof r_n !== 'string') {
        set_err('We could not issue your key. Try again in a moment.')
        set_phase_state('error')
        return
      }
      const json = rw.decrypt_payload<api_envelope<finish_data>>(
        { b: r_b, n: r_n },
        session.session_key,
        rw.TAG_F,
      )

      if (!json.success || !json.data) {
        set_err(json.error ?? 'We could not issue your key. Try again in a moment.')
        set_phase_state('error')
        return
      }

      set_key(json.data)
      set_phase_state('success')

      // - persist the key into localStorage so the /ad-reward/<slug> management view picks it up   - \\
      // - under "Your keys". value is AES-GCM encrypted via rw.ls_encrypt so DevTools inspection   - \\
      // - sees an opaque base64 blob instead of the script_key in plaintext.                       - \\
      try {
        const ls_k   = '__aegis_reward_keys_' + slug_token
        const cur_raw = window.localStorage.getItem(ls_k)
        const cur     = cur_raw ? (rw.ls_decrypt<Array<{ script_key: string }>>(cur_raw) ?? []) : []
        const next    = [
          ...(Array.isArray(cur) ? cur : []).filter(x => x.script_key !== json.data!.script_key),
          {
            script_key: json.data.script_key,
            expires_at: json.data.expires_at,
            issued_at : Math.floor(Date.now() / 1000),
            slug,
          },
        ]
        window.localStorage.setItem(ls_k, rw.ls_encrypt(next))
      } catch { /* quota / private — non-fatal */ }
    } catch {
      set_err('We could not reach the server.')
      set_phase_state('error')
    }

  }, [click_token, slug_token, session])

  // - no sitekey configured = no captcha gate. once /b has handed us a session, fire /f straight   - \\
  // - through to the issuing phase.                                                                  - \\
  useEffect(() => {

    if (__sitekey)                 return
    if (!session)                  return
    if (phase_state !== 'verify')  return
    do_finish(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, phase_state])

  // - mount the Turnstile widget inside the verify state. mirrors the implementation in the       - \\
  // - landing page: inject script once, poll for window.turnstile, render explicitly with inline   - \\
  // - callback refs (avoids the global-symbol race the string-callback path had).                   - \\
  useEffect(() => {

    if (!__sitekey)                              return
    if (phase_state !== 'verify')                return
    if (turnstile_widget_ref.current === null)   return
    if (typeof window === 'undefined')           return

    if (!document.querySelector('script[data-aegis-turnstile]')) {
      const s = document.createElement('script')
      s.src   = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
      s.async = true
      s.defer = true
      s.setAttribute('data-aegis-turnstile', 'true')
      document.head.appendChild(s)
    }

    const w = window as unknown as {
      turnstile?: { render: (el: Element, opts: Record<string, unknown>) => string | undefined }
    }

    const try_render = () => {
      if (turnstile_rendered_ref.current)               return
      if (!turnstile_widget_ref.current || !w.turnstile) return
      w.turnstile.render(turnstile_widget_ref.current, {
        sitekey          : __sitekey,
        callback         : (token: string) => set_turnstile_token(token),
        'error-callback' : () => set_err('Captcha failed to load. Refresh and try again.'),
        'expired-callback': () => set_turnstile_token(null),
        theme            : 'dark',
        size             : 'flexible',
      })
      turnstile_rendered_ref.current = true
    }

    if (w.turnstile) {
      try_render()
    } else {
      const handle = setInterval(() => {
        if (w.turnstile) { clearInterval(handle); try_render() }
      }, 100)
      setTimeout(() => clearInterval(handle), 10_000)
    }

  }, [phase_state])

  const on_continue = useCallback(() => {
    if (!turnstile_token) return
    do_finish(turnstile_token)
  }, [turnstile_token, do_finish])

  const on_copy = async () => {
    if (!key) return
    try {
      await navigator.clipboard.writeText(key.script_key)
      set_copied(true)
      setTimeout(() => set_copied(false), 1500)
    } catch { /* secure-context required */ }
  }

  // - icon accent color per phase: emerald on success, default-soft otherwise. - \\
  const __icon_tint = phase_state === 'success' ? 'text-emerald-300' : 'text-foreground/60'

  return (

    <HuiModal state={state}>
      <HuiModal.Backdrop
        className="!bg-transparent"
        style    ={{ backdropFilter: 'none', WebkitBackdropFilter: 'none' }}
      >
        {/* - gradient backdrop-blur — matches beta_info_modal: top sharp, bottom blurred + dimmed. - */}
        <div
          aria-hidden ="true"
          className   ="fixed inset-0 pointer-events-none"
          style       ={{
            backdropFilter      : 'blur(16px)',
            WebkitBackdropFilter: 'blur(16px)',
            maskImage           : 'linear-gradient(to bottom, transparent 0%, transparent 20%, rgba(0,0,0,1) 100%)',
            WebkitMaskImage     : 'linear-gradient(to bottom, transparent 0%, transparent 20%, rgba(0,0,0,1) 100%)',
          }}
        />
        <div
          aria-hidden ="true"
          className   ="fixed inset-0 pointer-events-none"
          style       ={{
            background: 'linear-gradient(to bottom, transparent 0%, transparent 20%, rgba(0,0,0,0.45) 100%)',
          }}
        />
        <HuiModal.Container placement="center">
          <HuiModal.Dialog className="!p-0 overflow-hidden liquid-glass-border sm:!max-w-[440px] max-h-[calc(100dvh-2rem)] flex flex-col">

            {/* !!! animated icon — sits where the banner image would in beta_info_modal !!! */}
            <div className="relative w-full flex items-center justify-center pt-10 pb-6 bg-default-soft shrink-0">
              <div
                className={`flex items-center justify-center w-20 h-20 rounded-3xl ${phase_state === 'success' ? 'bg-emerald-500/10 ring-1 ring-emerald-400/30' : 'bg-default/40'}`}
              >
                <CircleCheckBig
                  size      ={42}
                  animate   ={phase_state === 'success'}
                  className ={__icon_tint}
                />
              </div>
            </div>

            {/* !!! title + body — content swaps with phase_state !!! */}
            <div className="px-5 pt-4">
              <h2 className="text-[20px] font-medium text-foreground leading-tight" style={{ letterSpacing: '-0.3px' }}>
                {phase_state === 'no_token'  && 'Session token missing'}
                {phase_state === 'loading'   && 'Getting ready'}
                {phase_state === 'verify'    && 'Quick check before your key'}
                {phase_state === 'issuing'   && 'Hang tight'}
                {phase_state === 'success'   && 'Reward claimed'}
                {phase_state === 'error'     && 'We could not issue your key'}
              </h2>
            </div>

            <div className="px-5 mt-2">
              <p className="text-[13.5px] leading-relaxed text-foreground/55">
                {phase_state === 'no_token' && 'Open this page from the reward link. The session token is missing from the URL.'}
                {phase_state === 'loading'  && 'Setting up a secure session, this should only take a second.'}
                {phase_state === 'verify'   && 'Solve the captcha so we can confirm you are a real person, then your key will be issued.'}
                {phase_state === 'issuing'  && 'We are issuing your reward key. This usually takes a second.'}
                {phase_state === 'success'  && key && (
                  <>Your key is ready. Copy it before it expires in <span className="text-foreground/85">{fmt_remaining(key.expires_at - now_s)}</span>.</>
                )}
                {phase_state === 'error'    && (err ?? 'Something went wrong. Try again in a moment.')}
              </p>
            </div>

            {/* !!! Turnstile widget — only rendered while in verify state with a sitekey configured !!! */}
            {phase_state === 'verify' && __sitekey && (
              <div className="px-5 mt-4">
                <div className="rounded-2xl bg-default/40 px-3 py-3 flex justify-center min-h-[68px]">
                  <div ref={turnstile_widget_ref} />
                </div>
              </div>
            )}

            {/* !!! key + copy button — only on success !!! */}
            {phase_state === 'success' && key && (
              <div className="px-5 mt-4">
                <div className="rounded-2xl bg-default/40 px-3 py-3 flex items-center gap-2">
                  <code className="font-mono text-[12px] text-foreground/80 truncate flex-1">{key.script_key}</code>
                  <Button
                    size      ="sm"
                    variant   ="ghost"
                    onPress   ={on_copy}
                    className ="shrink-0 bg-default/40 hover:bg-default/65"
                  >
                    {copied ? 'Copied' : 'Copy'}
                  </Button>
                </div>
              </div>
            )}

            {/* !!! footer actions — content swaps with phase_state !!! */}
            <div className="px-5 pt-5 pb-5 flex items-center gap-3">

              {phase_state === 'verify' && __sitekey && (
                <Button
                  variant   ="primary"
                  size      ="md"
                  onPress   ={on_continue}
                  isDisabled={!turnstile_token}
                >
                  {turnstile_token ? 'Continue' : 'Waiting for captcha…'}
                </Button>
              )}

              {phase_state === 'success' && (
                <Button
                  variant   ="primary"
                  size      ="md"
                  onPress   ={() => { window.location.href = `/ad-reward/${slug}` }}
                >
                  Done
                </Button>
              )}

              {phase_state === 'error' && (
                <Button
                  variant   ="primary"
                  size      ="md"
                  onPress   ={() => {
                    set_phase_state('loading')
                    set_err(null)
                    set_turnstile_token(null)
                    turnstile_rendered_ref.current = false
                  }}
                >
                  Try again
                </Button>
              )}

            </div>

          </HuiModal.Dialog>
        </HuiModal.Container>
      </HuiModal.Backdrop>
    </HuiModal>

  )

}
