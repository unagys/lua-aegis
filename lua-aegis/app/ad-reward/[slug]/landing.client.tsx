'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence, useReducedMotion, type MotionProps } from 'motion/react'
import Image from 'next/image'
import { Gift, Copy, ConfoundedSquare, DangerCircle, ArrowRight } from '@solar-icons/react'
import { Table } from '@hui-component/table'
import { Chip } from '@hui-component/chip'
import { Button } from '@hui-component/button'
import { Popover } from '@hui-component/popover'
import { ScrollShadow } from '@heroui/react'
import { DotLoader } from './_dot_loader'
import { compute_fingerprint } from './_fingerprint'
import { decrypt_bootstrap } from '@/lib/bootstrap_crypto'
import * as rw from '@/lib/reward_wire'
import { detect_incognito } from '@/lib/incognito_detect'
import { AegisLogo } from '@/components/icons/aegis_logo'
import { DiscordLogo } from '@/components/icons/discord_logo'
import { ThemeToggle } from './_theme_toggle'
import { discord_avatar_url, normalise_discord_avatar } from '@/lib/discord_avatar'
import { public_asset_path, public_asset_url } from '@/lib/public_asset_url'
import { position_from_step_url, send_attest } from './_attest'

// - public /r/<slug> — key management surface for the visitor. shows the reward header  - \\
// - with a START button and a list of keys this visitor has earned for this reward.       - \\
// -                                                                                          - \\
// - When reward.require_dc_oauth2=true (the new gated UX):                                   - \\
// -   - landing page first shows a "Sign in with Discord" card before any START affordance   - \\
// -   - after Discord OAuth, the __aegis_rwd_dc_user cookie carries the discord identity      - \\
// -   - key list is server-side, fetched from /api/v3/r/<slug>/my-keys; survives device swap  - \\
// -                                                                                            - \\
// - When require_dc_oauth2=false (the anonymous path):                                          - \\
// -   - no sign-in step — visitor sees START immediately                                          - \\
// -   - keys are read from /my-keys with no identity → currently returns empty (FingerprintJS     - \\
// -     integration is deferred per /learned/todo/00-rewards-production-readiness.md P1.5)        - \\
// -                                                                                                  - \\
// - style: dark skeuomorphic per todo/SKILL.md — scene #0f0f0f, raised shell                       - \\
// - #202020→#191919 with top-light inset highlights + black lift, inset wells for the              - \\
// - progress track and per-key rows.                                                                 - \\

// - wire shape from /b. single opaque field `d` carries the AES-GCM blob with salt + IV + ct+tag - \\
// - all packed. discord_user + policy flags + session creds all live INSIDE the blob — nothing    - \\
// - readable on the wire surface. oauth_start_url is not on the wire either; we rebuild it from   - \\
// - the slug already present in window.location.                                                   - \\
// - /b response data is `{ [daily_name('d')]: blob }` — the outer JSON key rotates every UTC day. - \\
// - typed as a permissive record so we can read by the runtime-derived key.                       - \\
type bootstrap_envelope = Record<string, string>

interface bootstrap_secret {
  reward_name: string
  project_name: string
  total_checkpoints: number
  require_dc_oauth2: boolean
  require_discord_server: boolean
  require_server_tag: boolean
  discord_server_invite: string | null
  discord_server_name: string | null
  discord_server_icon_url: string | null
  fingerprinting: boolean
  block_incognito: boolean
  allow_extend: boolean
  reward_duration_s: number
  discord_user: { id: string; username: string; avatar: string | null } | null
  // - session credentials for the wire-encryption layer. extracted after decrypting /b, stored in - \\
  // - a useState pair, used by every subsequent reward API call through rw.reward_request().      - \\
  session_token: string
  session_key_b64: string
}

interface bootstrap_data {
  reward_name: string
  project_name: string
  total_checkpoints: number
  require_dc_oauth2: boolean
  require_discord_server: boolean
  require_server_tag: boolean
  discord_server_invite: string | null
  discord_server_name: string | null
  discord_server_icon_url: string | null
  fingerprinting: boolean
  block_incognito: boolean
  allow_extend: boolean
  reward_duration_s: number
  discord_user?: { id: string; username: string; avatar: string | null } | null
  oauth_start_url: string
}

// - sitekey is bundled into the client via NEXT_PUBLIC_TURNSTILE_SITE_KEY so the verify modal     - \\
// - can mount Turnstile BEFORE we have a token to spend on /bootstrap. CF sitekeys are public by  - \\
// - design + hostname-bound, so bundling is safe. empty string = no captcha required.              - \\
const __sitekey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? '').trim()

interface api_envelope<T> {
  success: boolean
  data?: T
  error?: string
  code?: string
  blacklist?: { hours: number; reason: string | null }
  cooldown?: { wait_s: number }
}

interface stored_key {
  script_key: string
  expires_at: number
  issued_at: number
}

// - shape of an ad-reward legal doc (privacy /pp + terms /tos). rendered in-panel by LegalDocBody. - \\
type legal_doc_content = { title: string; intro: string; sections: { heading: string; body: string[] }[] }

// !!! SPLIT-LAYOUT TOKENS — Monet hero card (left) + light/dark content panel (right). !!!
// - light-first; every `rdark:` half flips with the app's .dark class. the root layout seeds that  - \\
// - class from the __atmc__theme cookie + OS fallback, and this page has no layout override, so it  - \\
// - follows the visitor's preference — that's the "supports dark mode" behaviour.                   - \\

// - page surface behind the split. - \\
const __page = 'bg-white rdark:bg-[#0e0e0e]'
// - text grades. head = title/body, sub = muted subline, soft/faint = the chip's two lines. - \\
const __t_head  = 'text-[#1b1b1b] rdark:text-white'
const __t_sub   = 'text-[#8d8d8d] rdark:text-white/50'
const __t_soft  = 'text-[#6c6c6c] rdark:text-white/60'
const __t_faint = 'text-[#9a9a9a] rdark:text-white/40'
// - primary Start pill: charcoal on light, inverts to a white pill on dark (app CTA convention). - \\
const __pill = 'bg-[#2d2d2d] text-white hover:bg-[#262626] rdark:bg-white rdark:text-[#1a1a1a] rdark:hover:bg-white/90'
// - secondary / soft pill (Try again, manual verify). - \\
const __pill_soft = 'bg-black/[0.05] text-[#1b1b1b] hover:bg-black/[0.08] rdark:bg-white/[0.08] rdark:text-white rdark:hover:bg-white/[0.12]'
// - inset well — key rows + skeletons. - \\
const __inset = 'bg-black/[0.04] rdark:bg-white/[0.06]'
// - tactile press easing for buttons + rows. - \\
const __ease = 'ease-[cubic-bezier(0.32,0.72,0,1)]'
// - white legibility shadow for brand + headline + legal sitting on the bright painting. - \\
const __photo_text_shadow: React.CSSProperties = { textShadow: '0 1px 16px rgba(0,0,0,0.45)' }

// - iOS-style continuous-corner smoothing. `corner-shape: squircle` is the proposed CSS standard - \\
// - that ships behind a flag in Chromium 131+ and is being implemented in WebKit; browsers that  - \\
// - don't recognise it fall back gracefully to the standard rounded corner.                       - \\
const __squircle: React.CSSProperties = { cornerShape: 'squircle' } as React.CSSProperties

// - provider name → reward-icon asset path. mirrors the table in app/(dashboard)/rewards/page.tsx - \\
// - unknown providers fall through to null and the icon isn't rendered (text-only).                - \\
const __provider_icons: Record<string, string> = {
  'Linkvertise': public_asset_url('/assets/rewards/linkvertise.reward.png'),
  'Work.ink'   : public_asset_url('/assets/rewards/workink.reward.png'),
  'Lootlabs'   : public_asset_url('/assets/rewards/lootlabs.reward.png'),
  'Lockr.so'   : public_asset_url('/assets/rewards/lockr.reward.png'),
  'Shrtfly'    : public_asset_url('/assets/rewards/shrtfly.reward.png'),
  'ShrinkEarn' : public_asset_url('/assets/rewards/shrinkearn.reward.png'),
  'Rinku.pro'  : public_asset_url('/assets/rewards/rinkupro.reward.png'),
  'BstShrt'    : public_asset_url('/assets/rewards/bstshrt.png'),
}

function fmt_remaining(seconds: number): string {

  if (seconds <= 0) return 'Expired'
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`

}

// - verbose duration with full unit words, largest-first. drops leading zero units, and omits   - \\
// - seconds once days are present so it stays readable. e.g. 89 → "1 minute 29 seconds",         - \\
// - 5361 → "1 hour 29 minutes 21 seconds", 91680 → "1 day 1 hour 28 minutes".                     - \\
function fmt_duration_long(seconds: number): string {

  const total = Math.max(0, Math.floor(seconds))
  const d = Math.floor(total / 86400)
  const h = Math.floor((total % 86400) / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60

  const parts: string[] = []
  const push = (n: number, unit: string) => { if (n > 0) parts.push(`${n} ${unit}${n === 1 ? '' : 's'}`) }

  push(d, 'day')
  push(h, 'hour')
  push(m, 'minute')
  if (d === 0) push(s, 'second')          // - once days show, seconds are noise - \\

  return parts.length > 0 ? parts.join(' ') : '0 seconds'

}

// - discord_avatar_url moved to @/lib/discord_avatar so the save-side (OAuth callback) + the     - \\
// - read-side (users dashboard + this page) all share one implementation.                         - \\

// - lightweight browser-name detect for the "browser blocked" copy (display only; the server's - \\
// - normalize_browser is the authority for the actual block decision).                          - \\
function detect_browser_name(): string {

  if (typeof navigator === 'undefined') return 'this browser'
  const ua = navigator.userAgent
  if (/Edg\//.test(ua))       return 'Edge'
  if (/OPR\/|Opera/.test(ua)) return 'Opera'
  if (/Firefox\//.test(ua))   return 'Firefox'
  if (/Chrome\//.test(ua))    return 'Chrome'
  if (/Safari\//.test(ua))    return 'Safari'
  return 'this browser'

}

// - copy with a legacy fallback: the async Clipboard API is missing/blocked in many mobile   - \\
// - in-app browsers (Discord webview) that open these reward links. returns whether it landed. - \\
async function copy_to_clipboard(text: string): Promise<boolean> {

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch { /* fall through to the legacy path */ }
  }

  try {
    const el          = document.createElement('textarea')
    el.value          = text
    el.readOnly       = true
    el.style.position = 'fixed'
    el.style.top      = '0'
    el.style.opacity  = '0'
    document.body.appendChild(el)
    el.focus()
    el.select()
    el.setSelectionRange(0, text.length)
    const ok = document.execCommand('copy')
    document.body.removeChild(el)
    return ok
  } catch {
    return false
  }

}

// - copy button for one reward key. composes three transitions-dev motions, all driven by the - \\
// - per-row `copied` flag the parent owns:                                                       - \\
// -   · icon-swap     — the Copy glyph cross-fades to a check                                     - \\
// -   · success-check — the check rotates + bobs in and draws its stroke                          - \\
// -   · text-swap     — the key blurs out and "Copied to clipboard" slides in (and back)          - \\
interface copy_key_button_props {
  script_key : string
  copied     : boolean
  on_copy    : () => void
}

function CopyKeyButton({ script_key, copied, on_copy }: copy_key_button_props) {

  const text_ref  = useRef<HTMLSpanElement | null>(null)
  const did_mount = useRef(false)

  // - text-swap scoped to THIS row's span via a ref (one button per key, so no querySelector).   - \\
  // - 3-phase: exit up+blur → swap textContent + jump below (no transition) → reflow → settle.    - \\
  // - skips the mount run so first paint just shows the key.                                       - \\
  useEffect(() => {

    const el = text_ref.current
    if (!el) return
    if (!did_mount.current) {
      did_mount.current = true
      return
    }

    const next = copied ? 'Copied to clipboard' : script_key
    const dur  = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--text-swap-dur')) || 150

    el.classList.add('is-exit')
    const t = setTimeout(() => {
      el.textContent = next
      el.classList.remove('is-exit')
      el.classList.add('is-enter-start')
      void el.offsetHeight                  // - force reflow so the enter actually animates - \\
      el.classList.remove('is-enter-start')
    }, dur)
    return () => clearTimeout(t)

  }, [copied, script_key])

  return (
    <button
      onClick={on_copy}
      title={copied ? 'Copied!' : 'Click to copy'}
      className={`group inline-flex items-center gap-2 max-w-[260px] text-left cursor-pointer text-[#8d8d8d] hover:text-[#1b1b1b] rdark:text-white/45 rdark:hover:text-white transition-colors ${__ease}`}
    >
      {/* icon-swap slot: Copy (a) cross-fades to the check (b); the check also runs success-check. */}
      <span className="t-icon-swap shrink-0" data-state={copied ? 'b' : 'a'}>
        <span className="t-icon" data-icon="a">
          <Copy size={14} color="currentColor" weight="Linear" aria-hidden />
        </span>
        <span className="t-icon t-success-check text-emerald-400" data-icon="b" data-state={copied ? 'in' : 'out'} aria-hidden>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
            <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </span>
      <span
        ref={text_ref}
        className="t-text-swap min-w-0 truncate font-mono text-[13px] text-[#2c2c2c] group-hover:text-black rdark:text-white/85 rdark:group-hover:text-white"
      >
        {script_key}
      </span>
    </button>
  )

}

// - renders an ad-reward legal doc (title + intro + sections) inside the panel. shared by the    - \\
// - privacy gate and the footer-triggered legal viewer. null doc → loading dots.                  - \\
function LegalDocBody({ doc }: { doc: legal_doc_content | null }) {

  if (!doc) {
    return (
      <div className="h-full flex items-center justify-center py-12">
        <DotLoader />
      </div>
    )
  }

  return (
    <>
      <h1 className="text-[20px] sm:text-[24px] font-medium text-[#1b1b1b] rdark:text-white tracking-[-1px]">{doc.title}</h1>
      <div className="mt-4 space-y-5 pb-2">
        <p className="text-[14px] sm:text-[15px] leading-relaxed text-[#6c6c6c] rdark:text-white/55">{doc.intro}</p>
        {doc.sections.map((s, i) => (
          <div key={i} className="space-y-1.5">
            <h2 className="text-[15px] sm:text-[16px] font-medium text-[#2c2c2c] rdark:text-white/85">{s.heading}</h2>
            {s.body.map((b, j) => (
              <p key={j} className="text-[14px] sm:text-[15px] leading-relaxed text-[#6c6c6c] rdark:text-white/55">{b}</p>
            ))}
          </div>
        ))}
      </div>
    </>
  )

}

// - shared "success" mark: a check glyph in a muted circle. one source for the checkpoint-complete, - \\
// - key-issued, and server-verified beats so all three stay visually identical.                      - \\
function SuccessCheckGlyph() {

  return (
    <div className="flex items-center justify-center w-12 h-12 rounded-full bg-black/[0.05] rdark:bg-white/10">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={__t_head} aria-hidden>
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
    </div>
  )

}

export default function RewardLandingClient({ slug, slug_token, not_found = false }: { slug: string; slug_token: string; not_found?: boolean }) {

  // - `slug` is the human-friendly /ad-reward/<slug> page URL piece — kept for hrefs back to the   - \\
  // - landing page. `slug_token` is the opaque 32-hex used in every public API URL so the network  - \\
  // - tab never reveals the reward's real slug.                                                     - \\

  const [boot, set_boot] = useState<bootstrap_data | null>(null)
  // - session credentials handed back inside the encrypted /b response. every subsequent reward    - \\
  // - call uses these via rw.reward_request(). null until /b succeeds; presence implies "we can    - \\
  // - talk to the encrypted reward API".                                                            - \\
  const [session, set_session] = useState<{ session_token: string; session_key: Uint8Array } | null>(null)
  const [err, set_err] = useState<string | null>(null)
  // - loading is FALSE initially. /bootstrap is not fetched on mount — fetch only fires after  - \\
  // - the visitor solves Turnstile + clicks Continue. while the fetch is in flight, loading is  - \\
  // - true and the skeleton renders. when no captcha is configured (sitekey empty), we kick the  - \\
  // - fetch immediately and skip the verify gate.                                                 - \\
  const [loading, set_loading] = useState(false)
  const [starting, set_starting] = useState(false)
  // - Discord server gate. server_ok flips true once /m confirms membership (on load for existing  - \\
  // - members, on tab-return after Join, or via the manual button). just_verified shows the brief  - \\
  // - "you're in" flash before the gate fades. verify_state drives the verify button + feedback.   - \\
  const [server_ok, set_server_ok]         = useState(false)
  const [just_verified, set_just_verified] = useState(false)
  const [verify_state, set_verify_state]   = useState<'idle' | 'checking' | 'need_join' | 'need_tag' | 'unavailable'>('idle')
  // - true once the first probe has resolved. gates the join prompt so existing members (the probe - \\
  // - clears them on load) never flash the gate, and non-members see it only after the check runs. - \\
  const [checked_once, set_checked_once]   = useState(false)
  const verify_inflight = useRef(false)
  const verify_last_ts  = useRef(0)
  const [keys, set_keys] = useState<stored_key[]>([])
  const [copied_k, set_copied_k] = useState<string | null>(null)
  const [now_s, set_now_s] = useState(() => Math.floor(Date.now() / 1000))
  const [turnstile_token, set_turnstile_token] = useState<string | null>(null)
  // - motion respects the visitor's reduced-motion preference (fade only, no slide/blur). - \\
  const reduce_motion = useReducedMotion()
  // - blacklist (fingerprint/ip/discord) — set when /s returns BLACKLISTED. terminal. - \\
  const [blacklisted, set_blacklisted] = useState<{ hours: number; reason: string | null } | null>(null)
  // - cooldown wall-clock target (epoch seconds). set when /s returns COOLDOWN_ACTIVE; the now_s - \\
  // - ticker drives a live countdown shown above the Start button. null = no active cooldown.    - \\
  const [cooldown_until, set_cooldown_until] = useState<number | null>(null)
  const turnstile_widget_ref = useRef<HTMLDivElement | null>(null)
  // - tracks whether turnstile.render() already ran on this container so StrictMode's double - \\
  // - effect invocation doesn't try to render a second widget into the same DOM node.        - \\
  const turnstile_rendered_ref = useRef<boolean>(false)
  // - entry-gate modal. starts true when a sitekey is bundled (NEXT_PUBLIC_TURNSTILE_SITE_KEY) so - \\
  // - the visitor sees the captcha BEFORE any /bootstrap fetch fires. closes only after they solve. - \\
  const [verify_open, set_verify_open] = useState<boolean>(not_found ? false : __sitekey !== '')
  // - "read me first" privacy gate — shown right after verification, until the visitor accepts. - \\
  // - default open so content never flashes first; an effect drops it if already accepted.       - \\
  const [privacy_open, set_privacy_open] = useState<boolean>(true)
  // - privacy-policy content fetched from /api/v3/r/pp (moved off the client). null = still loading. - \\
  const [pp, set_pp] = useState<legal_doc_content | null>(null)
  // - ad-reward terms of service (GET /api/v3/r/tos), same shape as pp. fetched alongside pp.    - \\
  const [tos, set_tos] = useState<legal_doc_content | null>(null)
  // - in-panel legal viewer opened from the footer links (no redirect). null = closed.           - \\
  const [legal_view, set_legal_view] = useState<'terms' | 'privacy' | null>(null)
  // - browser/country block — set when /s returns BROWSER_BLOCKED / COUNTRY_BLOCKED. terminal. - \\
  const [blocked, set_blocked] = useState<{ kind: 'browser' | 'country'; name?: string } | null>(null)
  // - anti-bypass flag — set when the /ads callback bounces back with ?err=bypass (hard-probe block). terminal. - \\
  const [bypass_detected, set_bypass_detected] = useState(false)
  // - adblock flag — set when /start returns ADBLOCK_BLOCKED. recoverable: the panel asks the visitor - \\
  // - to disable their ad blocker + offers a Refresh that reloads clean. - \\
  const [adblock_detected, set_adblock_detected] = useState(false)

  // - intermediate-checkpoint return. the /ads callback now bounces the visitor back here with   - \\
  // - ?cp=<position> instead of redirecting straight to the next step, so we can flash a          - \\
  // - "Checkpoint N completed!" panel and auto-advance after a 2s beat. next_url is rebuilt from  - \\
  // - slug_token + position; the click_token still rides the httpOnly cookie the step handler     - \\
  // - reads. set from the URL in a mount effect (NOT a lazy initializer) so SSR + client agree —  - \\
  // - reading window.location during render diverges the two trees and trips React hydration.     - \\
  const [checkpoint_done, set_checkpoint_done] = useState<{ position: number; next_url: string; next_provider: string | null } | null>(null)

  // - flow error surfaced via ?err= when a navigation endpoint (the /ads callback or a /p/[idx]   - \\
  // - step) found the session expired/finished. instead of dumping raw JSON on those top-level    - \\
  // - navigations, the server bounces back here with ?err=<code>; we map it to a friendly message - \\
  // - + show a recoverable error panel. set from the URL in a mount effect (see hydration note     - \\
  // - above) rather than a lazy initializer.                                                        - \\
  const [flow_error, set_flow_error] = useState<string | null>(null)
  // - heading that goes with flow_error. one panel serves every ?err= code, so the title has to move - \\
  // - with the body or a browser-check failure reads as "Session expired".                            - \\
  const [flow_title, set_flow_title] = useState<string>('Session expired')

  // - result modal — opens when the callback handler redirected us back with ?ct=<click_token>. - \\
  // - that means the visitor just finished the chain. we POST /finish, render the issued key in   - \\
  // - a modal, and let them copy it without leaving the page. dedicated /done route deprecated.    - \\
  // -                                                                                                - \\
  // - phase machine: 'verify' (turnstile gate) → 'issuing' (POST /finish in flight) →                 - \\
  // - 'success' (key returned) | 'error' (server rejected). result_open + result_phase replace the    - \\
  // - older "is result_key set?" check so the success state never paints until the visitor solves     - \\
  // - the captcha AND /finish responds successfully.                                                   - \\
  const [result_open, set_result_open] = useState(false)
  const [result_phase, set_result_phase] = useState<'verify' | 'issuing' | 'success' | 'error'>('verify')
  const [result_ct, set_result_ct] = useState<string | null>(null)
  const [result_err, set_result_err] = useState<string | null>(null)
  const [result_code, set_result_code] = useState<string | null>(null)
  // - no separate Turnstile widget for the result modal: the entry-gate captcha that fires before  - \\
  // - /b already proved humanity. once /b lands a session, do_finish auto-fires — the result modal  - \\
  // - just transitions verify → issuing → success/error without a second captcha prompt.            - \\
  // - incognito gate: proactive block modal. opens once we confirm boot.block_incognito=true   - \\
  // - AND the browser fingerprint flags incognito. cannot be closed — visitor has to switch to   - \\
  // - a non-private tab. server-side gate at /start is still in place as defence in depth.       - \\
  const [incognito_block_open, set_incognito_block_open] = useState(false)

  // - detect ?ct=<click_token> once on mount. opens the result modal in 'verify' phase so the     - \\
  // - visitor solves a fresh Turnstile widget BEFORE /finish runs. the entry-gate token they used  - \\
  // - on /bootstrap was consumed there + expired by now (ad chain takes minutes), so we mint a     - \\
  // - new captcha here. clears ?ct from the URL so a refresh doesn't re-fire the flow.              - \\
  // -                                                                                                 - \\
  // - IMPORTANT: do NOT open the result modal here. it would render on top of the entry-gate         - \\
  // - Turnstile and block the visitor from solving the captcha — they'd be stuck staring at          - \\
  // - "Preparing your key" forever because /b never fires without a Turnstile token. instead store    - \\
  // - the click_token only; a separate useEffect (below) opens the modal once /b has handed back a    - \\
  // - session, by which point we're ready to fire /f immediately.                                      - \\
  useEffect(() => {

    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const ct = params.get('ct')
    if (!ct) return

    // - do NOT strip ?ct= here. if /b fails (network / 503) the session never lands and the result   - \\
    // - modal never opens; keeping ?ct in the URL lets a refresh re-detect it and retry the claim.    - \\
    // - it is stripped only after a successful issue (see the success effect). /finish is idempotent   - \\
    // - (status 'completed' -> respond_with_existing) so a re-fire returns the SAME key, never a new   - \\
    // - one — the re-claim is safe.                                                                     - \\
    set_result_ct(ct)
    set_result_err(null)
    set_result_code(null)
    set_result_phase('verify')

  }, [slug])

  // - checkpoint return (client-only): detect ?cp=, set the completion state + strip ?cp=/?total= - \\
  // - from the URL so a refresh doesn't re-flash the panel. runs once on mount.                    - \\
  useEffect(() => {

    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const cp_raw = params.get('cp')
    if (!cp_raw) return
    const position = parseInt(cp_raw, 10)
    if (!Number.isFinite(position) || position < 1) return

    // - server stashes the NEXT checkpoint's provider on the bounce URL as `np=` so we can name it - \\
    // - in the completion panel without an extra round-trip. unknown / missing → null = generic line. - \\
    const __np_raw    = (params.get('np') ?? '').trim()
    const next_provider = __np_raw.length > 0 && __np_raw.length <= 64 ? __np_raw : null

    params.delete('cp')
    params.delete('total')
    params.delete('np')
    const new_url = window.location.pathname + (params.toString() ? `?${params}` : '')
    window.history.replaceState({}, '', new_url)

    set_checkpoint_done({ position, next_url: `/api/v3/r/${slug_token}/p/${position + 1}`, next_provider })

  }, [slug_token])

  // - once the completion state is set, auto-advance to the next step after a 2s beat. - \\
  useEffect(() => {

    if (!checkpoint_done) return
    // - attest for the NEXT checkpoint before handing the tab to the provider. the 2s beat that   - \\
    // - already exists gives the post room to land, and a failure just leaves no record — which     - \\
    // - the callback treats as a block, so this stays fail-closed without stalling the visitor.     - \\
    const t = setTimeout(() => {
      void send_attest(slug_token, position_from_step_url(checkpoint_done.next_url))
        .finally(() => { window.location.href = checkpoint_done.next_url })
    }, 2000)
    return () => clearTimeout(t)

  }, [checkpoint_done, slug_token])

  // - flow error (client-only): detect ?err=, map it to a friendly message, strip ?err= from the - \\
  // - URL so a refresh doesn't re-show the error panel. runs once on mount.                        - \\
  useEffect(() => {

    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const code = params.get('err')
    if (!code) return

    params.delete('err')
    const new_url = window.location.pathname + (params.toString() ? `?${params}` : '')
    window.history.replaceState({}, '', new_url)

    // - bypass bounce (?err=bypass) gets its own terminal panel, not the generic "start over" error. - \\
    if (code === 'bypass' || code === 'bypassing') {
      set_bypass_detected(true)
      return
    }

    // - one heading + message per failure cause. the callback used to bounce EVERY hard-probe block to  - \\
    // - the "Bypassing Detected!" panel, so a dropped browser check or an expired session read as an    - \\
    // - accusation. provider_setup stays the owner's problem — retrying can't help, so say so.          - \\
    const __flow_messages: Record<string, { title: string; body: string }> = {
      session_expired   : { title: 'Session expired',           body: 'Your session expired or was already completed. Start over to try again.' },
      verify_failed     : { title: 'Checkpoint not confirmed',  body: 'The ad provider could not confirm that checkpoint. Start over and complete it in one go.' },
      provider_setup    : { title: 'Reward not ready',          body: 'This reward is not finished being set up. Please let the owner know — retrying will not help yet.' },
      verify_browser    : { title: 'Browser check incomplete',  body: 'We could not finish the browser check for that step. Start over and keep this page open until the ad sends you back.' },
      verify_unavailable: { title: 'Verification unavailable',  body: 'Our verification service is briefly unavailable. Wait a moment, then start over.' },
      too_fast          : { title: 'That went too fast',        body: 'That checkpoint completed too quickly to be counted. Start over and let the ad page finish loading.' },
      browser_changed   : { title: 'Different browser',         body: 'That step finished in a different browser than the one that started it. Start over and complete the whole reward in one browser.' },
      network_changed   : { title: 'Network changed',           body: 'Your network changed in the middle of that step. Turn off any VPN or data saver, then start over.' },
    }
    const __flow = __flow_messages[code]
    set_flow_title(__flow?.title ?? 'Something went wrong')
    set_flow_error(__flow?.body  ?? 'Something went wrong. Start over to try again.')

  }, [])

  // - open the result modal as soon as we have BOTH the click_token and a session. by waiting for - \\
  // - the entry-gate Turnstile to complete first, the modal never blocks the captcha. the modal    - \\
  // - opens straight into 'verify' (briefly) and the existing auto-fire effect transitions it to    - \\
  // - 'issuing' → success/error.                                                                     - \\
  useEffect(() => {

    if (!result_ct) return
    if (!session) return
    if (result_open) return
    set_result_open(true)

  }, [result_ct, session, result_open])

  // - actually POST /f — called from on_result_continue once turnstile is solved, OR fired         - \\
  // - immediately when no sitekey is configured (dev / no-CF setup). the captcha token still rides - \\
  // - in the X-Aegis-Turnstile header so the server can siteverify (handler doesn't enforce yet — see - \\
  // - load_reward_or_404 in v3.rewards_public.controller.ts for parity work). the click_token + any  - \\
  // - other body fields are wrapped in AES-GCM via rw.reward_request().                              - \\
  // -                                                                                                  - \\
  // - WARNING: captcha_token (the Turnstile token) is sent as a plain header, NOT inside the          - \\
  // - encrypted body. that's intentional — server's verify_turnstile reads the header before          - \\
  // - decrypting anything, so it has to be plaintext-on-the-wire.                                     - \\
  // - dedupe guard: prevent double-fire on the SAME click_token. React StrictMode (dev) re-runs       - \\
  // - useEffect on mount and any time `do_finish`'s identity changes (when its deps change), and a    - \\
  // - double-tap of the Continue button can also re-enter. once /finish wins the server-side CAS,     - \\
  // - the second call hits "Session is being processed" and surfaces a confusing error to the user.    - \\
  // - keying the guard by click_token means each token fires at most once per page load.                - \\
  const __finish_fired_for = useRef<string | null>(null)

  // - latch set the moment a claim succeeds. the incognito gate effect depends on result_ct, which the - \\
  // - success effect nulls — that re-fires the gate, and since the render key sorts 'incognito' above   - \\
  // - 'result' a residual false-positive would throw the un-dismissable "open in a regular tab" wall    - \\
  // - OVER the key the visitor just earned. once latched, the gate bails so a success can never be      - \\
  // - re-blocked.                                                                                        - \\
  const __claim_done = useRef(false)

  const do_finish = useCallback(async (captcha_token: string | null) => {

    if (!result_ct) return
    if (__finish_fired_for.current === result_ct) return
    __finish_fired_for.current = result_ct
    if (!session) {
      // - session_key never landed (e.g. /b failed). nothing to encrypt with; bail with a clear     - \\
      // - error rather than firing a plaintext fallback.                                              - \\
      set_result_err('Session not initialised')
      set_result_code(null)
      set_result_phase('error')
      // - reset the guard so the user can retry once a session lands (e.g. after a Turnstile recovery). - \\
      __finish_fired_for.current = null
      return
    }
    set_result_phase('issuing')
    set_result_err(null)
    set_result_code(null)

    try {
      // - manual fetch so we can attach the X-Aegis-Turnstile header alongside the encrypted body. - \\
      // - mirrors rw.reward_request internally; we just need header control here. JSON field names  - \\
      // - rotate daily via rw.daily_name() — both directions.                                        - \\
      const env = rw.encrypt_payload({ click_token: result_ct }, session.session_key, rw.TAG_F)
      const f_st = rw.daily_name('st')
      const f_b = rw.daily_name('b')
      const f_n = rw.daily_name('n')
      const headers: HeadersInit = { 'content-type': 'application/json' }
      if (captcha_token) headers['x-aegis-turnstile'] = captcha_token

      const res = await fetch(`/api/v3/r/${slug_token}/f`, {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify({ [f_st]: session.session_token, [f_b]: env.b, [f_n]: env.n }),
        // - 15s timeout: a stalled origin (mid web-app restart) becomes a recoverable error, not a    - \\
        // - forever-stuck "issuing" spinner. /finish is idempotent (CAS → respond_with_existing), so  - \\
        // - a retry returns the same key.                                                              - \\
        signal: AbortSignal.timeout(15000),
      })
      const raw = await res.json() as Record<string, string>
      // - decode tolerantly across ±1 UTC day (server day may differ from this browser's day). - \\
      const r_b = rw.read_daily_field(raw, 'b')
      const r_n = rw.read_daily_field(raw, 'n')
      if (typeof r_b !== 'string' || typeof r_n !== 'string') {
        set_result_err('Unable to issue key')
        set_result_code(null)
        set_result_phase('error')
        __finish_fired_for.current = null
        return
      }
      const json = rw.decrypt_payload<api_envelope<{ script_key: string; expires_at: number }>>(
        { b: r_b, n: r_n },
        session.session_key,
        rw.TAG_F,
      )

      if (!json.success || !json.data) {
        set_result_err(json.error ?? 'Unable to issue key')
        set_result_code(json.code ?? null)
        set_result_phase('error')
        __finish_fired_for.current = null
        return
      }
      set_result_phase('success')
      __claim_done.current = true

      // - surface the freshly-issued key in the main table right away — the panel auto-advances to - \\
      // - the Get-Key view and /k isn't re-fetched, so add it to `keys` so the visitor doesn't lose it. - \\
      set_keys(prev => [
        { script_key: json.data!.script_key, expires_at: json.data!.expires_at, issued_at: Math.floor(Date.now() / 1000) },
        ...prev.filter(k => k.script_key !== json.data!.script_key),
      ])

      // - also persist to localStorage so the list survives a reload. value is AES-GCM encrypted - \\
      // - is AES-GCM encrypted via rw.ls_encrypt — anyone opening DevTools → Application sees    - \\
      // - only an opaque base64 blob, not the script_key in plaintext.                             - \\
      try {
        const ls_k = '__aegis_reward_keys_' + slug_token
        const cur_raw = window.localStorage.getItem(ls_k)
        const cur = cur_raw ? (rw.ls_decrypt<Array<{ script_key: string }>>(cur_raw) ?? []) : []
        const next = [
          ...(Array.isArray(cur) ? cur : []).filter(x => x.script_key !== json.data!.script_key),
          { script_key: json.data.script_key, expires_at: json.data.expires_at, issued_at: Math.floor(Date.now() / 1000) },
        ]
        window.localStorage.setItem(ls_k, rw.ls_encrypt(next))
      } catch { /* quota / private — non-fatal */ }
    } catch {
      set_result_err('Network error')
      set_result_code(null)
      set_result_phase('error')
      __finish_fired_for.current = null
    }

  }, [result_ct, slug_token, session])

  // - auto-fire do_finish once BOTH the click_token (?ct=) and the session (/b) are ready. covers - \\
  // - both paths: production (entry-gate Turnstile → /b → session) and dev (no sitekey → /b runs   - \\
  // - immediately on mount). no second captcha in the result modal — the entry-gate already proved - \\
  // - humanity, and re-prompting would just confuse the visitor.                                    - \\
  useEffect(() => {

    if (!result_ct) return
    if (!session) return
    if (result_phase !== 'verify') return
    do_finish(null)

  }, [result_ct, session, result_phase, do_finish])

  // - checkpoint-completed → auto-advance to the Get-Key panel ~1s after the key is issued. - \\
  useEffect(() => {

    if (!result_open)               return
    if (result_phase !== 'success') return
    const t = setTimeout(() => {
      set_result_open(false)
      set_result_ct(null)
      // - claim succeeded: NOW strip ?ct= so a later refresh doesn't re-open the flow. deferred to     - \\
      // - here (not mount) so a failed /b leaves ?ct= recoverable via refresh.                         - \\
      if (typeof window !== 'undefined') {
        const __p = new URLSearchParams(window.location.search)
        if (__p.has('ct')) {
          __p.delete('ct')
          window.history.replaceState({}, '', window.location.pathname + (__p.toString() ? `?${__p}` : ''))
        }
      }
    }, 1000)
    return () => clearTimeout(t)

  }, [result_open, result_phase])

  // - parse ?oauth_error= once on mount. independent of /bootstrap fetch so the hint shows even - \\
  // - while the verify gate is still up.                                                         - \\
  useEffect(() => {

    if (typeof window === 'undefined') return
    const oauth_err = new URLSearchParams(window.location.search).get('oauth_error')
    if (!oauth_err) return
    set_err(`Discord sign-in failed: ${oauth_err.replace(/_/g, ' ')}`)
    const url = new URL(window.location.href)
    url.searchParams.delete('oauth_error')
    window.history.replaceState({}, '', url.toString())

  }, [])

  // - the bootstrap fetch. only callable after the verify gate clears (or immediately if there's - \\
  // - no sitekey configured). hits the obfuscated /b endpoint; response carries the AES-GCM blob   - \\
  // - that holds policy + session_token + session_key. once decrypted, every subsequent reward     - \\
  // - request (/i, /s, /f, /k) is encrypted with that session_key via rw.reward_request().          - \\
  const fetch_bootstrap = useCallback(async (captcha_token: string | null) => {

    set_loading(true)
    set_err(null)
    try {
      const headers: HeadersInit = { 'content-type': 'application/json' }
      if (captcha_token) headers['x-aegis-turnstile'] = captcha_token

      // - /b stays the only plaintext-shape exchange: no session yet, so the body is just the AES- - \\
      // - GCM envelope with pepper-derived key. parallelism with /k removed — /k needs session     - \\
      // - credentials that /b is responsible for handing back. response shape is bare              - \\
      // - `{ [daily_d]: <blob> }` — no success/data/requestid envelope, HTTP status signals errors. - \\
      // - 15s timeout: a stalled origin (mid web-app restart) must surface a recoverable error, not - \\
      // - leave the page spinning forever with no session. set_err lets the visitor reload + retry.  - \\
      const boot_res = await fetch(`/api/v3/r/${slug_token}/b`, { credentials: 'same-origin', headers, signal: AbortSignal.timeout(15000) })
      if (!boot_res.ok) {
        set_err('Unable to load reward')
        return
      }
      const boot_json = await boot_res.json() as bootstrap_envelope

      let session_ctx: { session_token: string; session_key: Uint8Array }
      try {
        // - decode tolerantly across ±1 UTC day (server day may differ from this browser's day). - \\
        const blob = rw.read_daily_field(boot_json, 'd')
        if (typeof blob !== 'string') {
          set_err('Unable to verify reward configuration')
          return
        }
        const pol = await decrypt_bootstrap<bootstrap_secret>(blob)
        const session_key = rw.decode_session_key(pol.session_key_b64)
        session_ctx = { session_token: pol.session_token, session_key }
        set_session(session_ctx)
        set_boot({
          reward_name: pol.reward_name,
          project_name: pol.project_name,
          discord_user: pol.discord_user,
          // - OAuth start endpoint renamed: /oauth/discord/start → /o/s. the visitor's browser     - \\
          // - top-level-navigates here so the URL stays plaintext — the rename is the obfuscation. - \\
          oauth_start_url: `/api/v3/r/${slug_token}/o/s`,
          total_checkpoints: pol.total_checkpoints,
          require_dc_oauth2: pol.require_dc_oauth2,
          require_discord_server: pol.require_discord_server,
          require_server_tag: pol.require_server_tag,
          discord_server_invite: pol.discord_server_invite,
          discord_server_name: pol.discord_server_name,
          discord_server_icon_url: pol.discord_server_icon_url,
          fingerprinting: pol.fingerprinting,
          block_incognito: pol.block_incognito,
          allow_extend: pol.allow_extend,
          reward_duration_s: pol.reward_duration_s,
        })
      } catch (e) {
        console.error('[reward] bootstrap decrypt failed:', e)
        set_err('Unable to verify reward configuration')
        return
      }

      // - fetch /k (renamed /my-keys) with the freshly-minted session credentials. encrypted body  - \\
      // - + encrypted response; the inner payload is still the same { keys: stored_key[] } shape.   - \\
      try {
        const inner = await rw.reward_request<{ success: boolean; data?: { keys: stored_key[] } }>(
          `/api/v3/r/${slug_token}/k`,
          'GET',
          session_ctx,
          rw.TAG_K,
        )
        if (inner.success && inner.data) set_keys(inner.data.keys)
      } catch (e) {
        console.error('[reward] /k fetch failed:', e)
      }
    } catch {
      set_err('Network error')
    } finally {
      set_loading(false)
    }

  }, [slug_token])

  // - if no sitekey configured, skip the verify gate entirely and fetch immediately. otherwise   - \\
  // - the gate modal stays up until confirm_verify calls fetch_bootstrap.                         - \\
  useEffect(() => {

    if (not_found)        return                  // - no reward to bootstrap (unresolved slug)    - \\
    if (checkpoint_done)  return                  // - bouncing to the next step in 2s — skip /b   - \\
    if (flow_error)       return                  // - error panel up; "Start over" reloads clean  - \\
    if (bypass_detected)  return                  // - bypass panel up; terminal, no bootstrap      - \\
    if (adblock_detected) return                  // - adblock panel up; Refresh reloads clean      - \\
    if (__sitekey !== '') return                  // - verify gate handles the fetch trigger      - \\
    fetch_bootstrap(null)                         // - no captcha required = direct fetch on mount - \\

  }, [fetch_bootstrap, not_found, checkpoint_done, flow_error, bypass_detected, adblock_detected])

  // - countdown ticker - \\
  useEffect(() => {

    const i = setInterval(() => set_now_s(Math.floor(Date.now() / 1000)), 1000)
    return () => clearInterval(i)

  }, [])

  // - Turnstile widget mounts inside the entry-gate modal. uses NEXT_PUBLIC_TURNSTILE_SITE_KEY  - \\
  // - (bundled into the client at build time) so the widget can render BEFORE any /bootstrap     - \\
  // - call — the resulting token then unlocks /bootstrap. explicit-render mode so CF doesn't try - \\
  // - to auto-mount on .cf-turnstile elements.                                                    - \\
  useEffect(() => {

    if (!__sitekey) return
    if (!verify_open) return
    if (turnstile_widget_ref.current === null) return
    if (typeof window === 'undefined') return

    console.log('[turnstile] effect run, sitekey:', __sitekey.slice(0, 12) + '…')

    // - inject the script once per page lifetime. no `?onload=` query param: implicit-render -  - \\
    // - mode auto-fires for any .cf-turnstile element it sees, which we deliberately don't use.  - \\
    if (!document.querySelector('script[data-aegis-turnstile]')) {
      const s = document.createElement('script')
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
      s.async = true
      s.defer = true
      s.onload = () => console.log('[turnstile] script onload fired')
      s.onerror = (ev) => {
        console.error('[turnstile] script LOAD FAILED — ad blocker / network / CSP blocking challenges.cloudflare.com', ev)
        // - blocked script = no widget ever loads. show the recoverable Ad Block panel instead of - \\
        // - a dead verify gate (which renders as a blank page). Refresh re-runs clean once off.    - \\
        set_adblock_detected(true)
      }
      s.setAttribute('data-aegis-turnstile', 'true')
      document.head.appendChild(s)
      console.log('[turnstile] script tag injected')
    } else {
      console.log('[turnstile] script tag already present')
    }

    const w = window as unknown as {
      turnstile?: { render: (el: Element, opts: Record<string, unknown>) => string | undefined }
    }

    // - render exactly once per container. StrictMode runs effects twice in dev → the guard      - \\
    // - prevents the second invocation from stamping another widget into the same DOM node.      - \\
    const try_render = () => {
      if (turnstile_rendered_ref.current) return
      if (!turnstile_widget_ref.current || !w.turnstile) return
      // - inline function callbacks (NOT string lookups on window). string callbacks rely on a   - \\
      // - global symbol that Cloudflare resolves at success-time, which raced our React state and  - \\
      // - left the widget showing "Success!" while turnstile_token stayed null. function refs       - \\
      // - close over the setter directly.                                                            - \\
      const id = w.turnstile.render(turnstile_widget_ref.current, {
        sitekey: __sitekey,
        callback: (token: string) => {
          console.log('[turnstile] solved, token len:', token.length)
          set_turnstile_token(token)
        },
        'error-callback': (code: string) => {
          console.error('[turnstile] render error code:', code)
          set_err('Captcha failed to load. Refresh to try again.')
        },
        'expired-callback': () => {
          // - CF tokens expire after ~300s; clear so the Continue button re-disables and visitor - \\
          // - re-solves on the same widget.                                                        - \\
          console.log('[turnstile] token expired — clearing')
          set_turnstile_token(null)
        },
        // - 'auto' follows the visitor's OS colour scheme. Cloudflare doesn't read our .dark class, - \\
        // - but first-time reward visitors have no theme cookie so .dark already mirrors the OS.    - \\
        theme: 'auto',
        size: 'flexible',
      })
      // - render() returns undefined when CF rejects the call up-front (e.g. invalid sitekey - \\
      // - format). non-undefined return = widget mounted, may still error async via callback. - \\
      if (id === undefined) {
        console.error('[turnstile] render returned undefined — check sitekey + allowed hostnames in CF dashboard')
      }
      turnstile_rendered_ref.current = true
    }

    // - if the script already loaded, render now. otherwise poll briefly until window.turnstile - \\
    // - shows up (Cloudflare doesn't expose a stable "ready" event in explicit-render mode).     - \\
    if (w.turnstile) {
      console.log('[turnstile] script already loaded — rendering immediately')
      try_render()
    } else {
      console.log('[turnstile] polling for window.turnstile…')
      let elapsed_ms = 0
      const handle = setInterval(() => {
        elapsed_ms += 100
        if (w.turnstile) {
          clearInterval(handle)
          console.log('[turnstile] window.turnstile ready after', elapsed_ms, 'ms — rendering')
          try_render()
        }
      }, 100)
      // - hard timeout so we don't poll forever if the script never loads (ad blocker etc.) - \\
      setTimeout(() => {
        clearInterval(handle)
        if (!turnstile_rendered_ref.current) {
          console.error('[turnstile] TIMEOUT — script never made window.turnstile available within 10s. likely cause: ad blocker, network block, or CSP blocking challenges.cloudflare.com')
          // - silent block (script cancelled, no onerror) backstop: same recoverable panel. - \\
          set_adblock_detected(true)
        }
      }, 10_000)
    }

  }, [verify_open])

  const visible_keys = useMemo(
    () => keys.slice().sort((a, b) => b.issued_at - a.issued_at),
    [keys],
  )
  const active_count = visible_keys.filter(k => k.expires_at === 0 || k.expires_at > now_s).length
  // - live cooldown remaining (seconds). recomputed every now_s tick → the notice counts down. - \\
  const cooldown_remaining = cooldown_until ? Math.max(0, cooldown_until - now_s) : 0

  // - derived auth state - \\
  const needs_discord = (boot?.require_dc_oauth2 === true || boot?.require_discord_server === true || boot?.require_server_tag === true) && !boot?.discord_user
  const signed_in = Boolean(boot?.discord_user)
  const needs_join = boot?.require_discord_server === true
  const needs_tag  = boot?.require_server_tag === true
  const needs_gate = needs_join || needs_tag
  // - the dedicated Join step shows whenever a signed-in visitor still has an unmet server/tag    - \\
  // - requirement. it also stays up briefly on just_verified so the "You're in" beat can play     - \\
  // - before the panel auto-advances to the Get Key view.                                         - \\
  const show_server_step = needs_gate && signed_in && (!server_ok || just_verified)
  const __gate_srv = boot?.discord_server_name ?? 'the server'
  const gate_title = needs_join && needs_tag ? `Join ${__gate_srv} & wear its tag`
                   : needs_tag               ? `Wear ${__gate_srv}'s tag first`
                   :                           `Join ${__gate_srv} first`
  const gate_sub   = needs_join && needs_tag ? `Be a member of ${__gate_srv} and display its server tag to claim this reward.`
                   : needs_tag               ? `Equip ${__gate_srv}'s server tag on your Discord profile to claim this reward.`
                   :                           `You need to be a member of ${__gate_srv} to claim this reward.`
  // - split the title around the server name so the server icon can sit inline right after it. - \\
  const __gate_parts     = gate_title.split(__gate_srv)
  const gate_title_lead  = __gate_parts[0]
  const gate_title_trail = __gate_parts.slice(1).join(__gate_srv)

  // - time-of-day greeting (visitor local time, off the now_s tick). only rendered post-/b in the - \\
  // - signed-in header, so reading the clock can't cause an SSR/hydration mismatch. English-only.  - \\
  const greeting = useMemo(() => {
    const h = new Date(now_s * 1000).getHours()
    if (h >= 5  && h < 12) return 'Good morning'
    if (h >= 12 && h < 17) return 'Good afternoon'
    if (h >= 17 && h < 21) return 'Good evening'
    return 'Good night'
  }, [Math.floor(now_s / 3600)])      // - recompute hourly, not every tick - \\

  // - actions - \\

  // - drop the privacy gate if the visitor already accepted it (localStorage, client-only). - \\
  useEffect(() => {

    try {
      if (window.localStorage.getItem('__ad_privacypolicyaccepted___') === '1') set_privacy_open(false)
    } catch { /* private mode / disabled storage — keep the gate up */ }

  }, [])

  // - fetch the privacy-policy content (served at /api/v3/r/pp — public GET, no auth). - \\
  useEffect(() => {

    if (not_found) return
    let cancelled = false
    ;(async () => {
      try {
        const res  = await fetch('/api/v3/r/pp', { credentials: 'same-origin' })
        const json = await res.json() as { success?: boolean; data?: legal_doc_content }
        if (!cancelled && json?.success && json.data) set_pp(json.data)
      } catch { /* leave pp null → the gate shows the loader */ }
    })()
    ;(async () => {
      try {
        const res  = await fetch('/api/v3/r/tos', { credentials: 'same-origin' })
        const json = await res.json() as { success?: boolean; data?: legal_doc_content }
        if (!cancelled && json?.success && json.data) set_tos(json.data)
      } catch { /* leave tos null → the viewer shows the loader */ }
    })()
    return () => { cancelled = true }

  }, [not_found])

  // - accept the privacy gate: persist + dismiss so the panel advances to the next state. - \\
  const accept_privacy = useCallback(() => {

    try { window.localStorage.setItem('__ad_privacypolicyaccepted___', '1') } catch { /* non-fatal */ }
    set_privacy_open(false)

  }, [])

  // - confirm-verify: visitor solved Turnstile + clicked Continue. closes the gate AND triggers - \\
  // - the deferred /bootstrap fetch with the token attached (X-Aegis-Turnstile header). NO esc / - \\
  // - backdrop close — this is an entry gate, not a dialog.                                       - \\
  const confirm_verify = useCallback(() => {

    if (!turnstile_token) return
    set_verify_open(false)
    fetch_bootstrap(turnstile_token)

  }, [turnstile_token, fetch_bootstrap])

  // - auto-advance the in-panel verification (Figma 597:18 has no Continue button): when Turnstile - \\
  // - hands back a token, fire confirm_verify. the verify_open guard makes it run once —           - \\
  // - confirm_verify flips verify_open=false, so the effect won't re-fire.                          - \\
  useEffect(() => {

    if (!verify_open)     return
    if (!turnstile_token) return
    confirm_verify()

  }, [verify_open, turnstile_token, confirm_verify])

  // - mount-time fingerprint + /i. fires once after /b returns and the session_key is in hand.    - \\
  // - computes the FULL fingerprint payload (canvas/audio/fonts/headless/lies/etc), encrypts it,  - \\
  // - POSTs to the obfuscated /i endpoint so the server stashes the plaintext in cookies. /s      - \\
  // - later reads the cookie and persists into reward_clicks.fingerprint on insert. also runs     - \\
  // - the proactive incognito gate against the same fingerprint.                                   - \\
  useEffect(() => {

    if (!boot) return
    if (!session) return
    // - never re-run the incognito gate once a claim has succeeded — it would re-block over the key. - \\
    if (__claim_done.current) return
    let cancelled = false

      ; (async () => {
        const fp = await compute_fingerprint().catch(e => {
          console.error('[fingerprint] mount compute failed', e)
          return null
        })
        if (cancelled || !fp) return

        // - proactive incognito gate. ORs three independent signal sources so a visitor flagged by   - \\
        // - ANY single one is blocked:                                                                 - \\
        // -   · fp.private_mode.is_private — multi-signal heavy probe (OPFS / canvas / WebRTC / etc.) - \\
        // -   · detect_incognito() — per-engine quota / OPFS / indexedDB tricks (chromium, safari,     - \\
        // -                          firefox). complementary to the fp probe; catches cases the fp     - \\
        // -                          probe misses.                                                     - \\
        // -   · automation tells (webdriver, headless score)                                            - \\
        // - matches server-side semantics for INCOGNITO_BLOCKED.                                         - \\
        const engine_incognito = await detect_incognito().catch(() => ({ is_private: false }))
        const looks_incognito =
          fp.private_mode.is_private
          || engine_incognito.is_private
          || fp.webdriver
          || fp.headless.score >= 5
        // - never pre-empt a return-to-claim trip: a visitor coming back with ?ct= already cleared    - \\
        // - /start's incognito gate, so re-blocking here would hide the key they just earned behind    - \\
        // - the un-dismissable modal (it sorts before the result modal in the render key).             - \\
        if (boot.block_incognito && looks_incognito && !result_ct) {
          set_incognito_block_open(true)
          return
        }

        // - POST /i. fire-and-forget; failures fall through to /s's body fields (legacy fallback). - \\
        try {
          await rw.reward_request(`/api/v3/r/${slug_token}/i`, 'POST', session, rw.TAG_I, { fingerprint: fp })
        } catch (e) {
          console.error('[fingerprint] /i POST failed', e)
        }
      })()

    return () => { cancelled = true }

  }, [boot, session, slug_token, result_ct])

  // - on_start fires the visitor flow. intent decides what happens at /finish when a row for   - \\
  // - (reward, identity) already exists:                                                        - \\
  // -   'new'    → user_renew_for_reward replaces user_key + resets key_expire (fresh key)      - \\
  // -   'extend' → user_extend_expire bumps key_expire (preserves user_key + HWID)               - \\
  // - bottom CTA ("Get New Key") + row Renew (expired) send 'new'; row +duration sends 'extend'. - \\
  const on_start = useCallback(async (intent: 'new' | 'extend' = 'new') => {

    if (starting) return
    if (!boot) return
    if (!session) return
    set_starting(true)
    set_err(null)
    set_cooldown_until(null)

    try {
      // - the full fingerprint payload was already posted to /i at mount time + lives in the    - \\
      // - __aegis_rwd_fp_<slug> cookie. server reads from cookie and stamps reward_clicks.       - \\
      // - fingerprint at insert. we still send the short visitor_id + is_incognito in the body   - \\
      // - so gates run on a stable short identity (32-char hex) without parsing the full JSON.   - \\
      let visitor_id: string | undefined
      let is_incognito: boolean | undefined
      const fp = (await compute_fingerprint().catch(e => {
        console.error('[fingerprint] compute failed', e)
        return null
      })) ?? null
      if (fp) {
        visitor_id = fp.visitorId.slice(0, 32)
        // - same OR composition as the mount-time gate: heavy fp probe + per-engine probe + auto -  - \\
        // - mation tells. detect_incognito() catches engines the fp probe misses (e.g. Safari       - \\
        // - private with OPFS quota tells).                                                          - \\
        const engine = await detect_incognito().catch(() => ({ is_private: false }))
        is_incognito =
          fp.private_mode.is_private
          || engine.is_private
          || fp.webdriver
          || fp.headless.score >= 5
      }

      // - no turnstile_token in this body. /b already gated humanity upstream; /s trusts the     - \\
      // - visitor by virtue of having reached this point with valid boot state + a session_key.   - \\
      const json = await rw.reward_request<api_envelope<{ click_token: string; step_url: string }>>(
        `/api/v3/r/${slug_token}/s`,
        'POST',
        session,
        rw.TAG_S,
        { visitor_id, is_incognito, intent },
      )
      if (!json.success || !json.data) {
        if (json.code === 'OAUTH_REQUIRED' && boot?.oauth_start_url) {
          window.location.href = boot.oauth_start_url
          return
        }
        if (json.code === 'DISCORD_SERVER_REQUIRED') {
          // - membership lapsed (left the server after verifying) — re-show the gate, not a toast. - \\
          set_server_ok(false)
          set_verify_state('need_join')
          set_starting(false)
          return
        }
        if (json.code === 'DISCORD_TAG_REQUIRED') {
          // - tag removed after verifying — re-show the gate asking them to re-equip it. - \\
          set_server_ok(false)
          set_verify_state('need_tag')
          set_starting(false)
          return
        }
        if (json.code === 'DISCORD_SERVER_UNAVAILABLE') {
          set_err('Discord server membership could not be verified. Try again later.')
          set_starting(false)
          return
        }
        if (json.code === 'BROWSER_BLOCKED') {
          set_blocked({ kind: 'browser', name: detect_browser_name() })
          set_starting(false)
          return
        }
        if (json.code === 'COUNTRY_BLOCKED') {
          set_blocked({ kind: 'country' })
          set_starting(false)
          return
        }
        if (json.code === 'BLACKLISTED') {
          set_blacklisted({ hours: json.blacklist?.hours ?? 0, reason: json.blacklist?.reason ?? null })
          set_starting(false)
          return
        }
        if (json.code === 'COOLDOWN_ACTIVE') {
          const wait_s = json.cooldown?.wait_s ?? 0
          if (wait_s > 0) set_cooldown_until(Math.floor(Date.now() / 1000) + wait_s)
          else            set_err(json.error ?? 'Cooldown active')
          set_starting(false)
          return
        }
        if (json.code === 'ADBLOCK_BLOCKED') {
          // - dedicated recoverable panel (mirrors Bypass Detected): disable adblock + Refresh. - \\
          set_adblock_detected(true)
          set_starting(false)
          return
        }
        set_err(json.error ?? 'Unable to start')
        set_starting(false)
        return
      }
      await send_attest(slug_token, position_from_step_url(json.data.step_url))
      window.location.href = json.data.step_url
    } catch {
      set_err('Network error')
      set_starting(false)
    }

  }, [slug_token, starting, boot, session])

  // - lightweight membership probe for the server gate. fired once when a signed-in visitor lands  - \\
  // - (covers existing members), again when they return to this tab after the Join link, and on    - \\
  // - the manual "I've joined" click. auto-checks are debounced ~4s; manual bypasses the debounce.  - \\
  // - UX-only — the real gate still runs server-side at /start, so this can't be spoofed to claim.  - \\
  const check_membership = useCallback(async (opts?: { manual?: boolean; silent?: boolean }) => {

    if (!session || (boot?.require_discord_server !== true && boot?.require_server_tag !== true)) return
    if (verify_inflight.current) return
    const nowt = Date.now()
    if (!opts?.manual && nowt - verify_last_ts.current < 4000) return
    verify_inflight.current = true
    verify_last_ts.current  = nowt
    set_verify_state('checking')
    try {
      const inner = await rw.reward_request<api_envelope<{ satisfied: boolean; member: boolean; tag_ok: boolean }>>(
        `/api/v3/r/${slug_token}/m`,
        'POST',
        session,
        rw.TAG_M,
        {},
      )
      if (inner.success && inner.data?.satisfied) {
        set_server_ok(true)
        // - success flash only after an explicit attempt — the silent on-load probe clears the   - \\
        // - gate for existing members without a celebration for something they didn't just do.   - \\
        if (!opts?.silent) set_just_verified(true)
        set_verify_state('idle')
      } else if (inner.success) {
        // - the on-load probe leaves the neutral prompt; an explicit attempt points at what's     - \\
        // - missing: not a member → "join"; member but no tag → "equip the tag".                  - \\
        const next = inner.data && inner.data.member === false ? 'need_join' : 'need_tag'
        set_verify_state(opts?.silent ? 'idle' : next)
      } else {
        set_verify_state(opts?.silent ? 'idle' : 'unavailable')
      }
    } catch {
      set_verify_state(opts?.silent ? 'idle' : 'unavailable')
    } finally {
      verify_inflight.current = false
      set_checked_once(true)
    }

  }, [session, boot?.require_discord_server, boot?.require_server_tag, slug_token])

  // - run the probe on load + on every tab-return until membership is confirmed. - \\
  useEffect(() => {

    if ((boot?.require_discord_server !== true && boot?.require_server_tag !== true) || !signed_in || server_ok || !session) return
    void check_membership({ silent: true })
    const on_visible = () => { if (document.visibilityState === 'visible') void check_membership() }
    window.addEventListener('focus', on_visible)
    document.addEventListener('visibilitychange', on_visible)
    return () => {
      window.removeEventListener('focus', on_visible)
      document.removeEventListener('visibilitychange', on_visible)
    }

  }, [boot?.require_discord_server, signed_in, server_ok, session, check_membership])

  // - clear the brief "you're in" success flash so the gate can fade out. - \\
  useEffect(() => {

    if (!just_verified) return
    const t = window.setTimeout(() => set_just_verified(false), 1600)
    return () => window.clearTimeout(t)

  }, [just_verified])

  // - visitor logout: clear the Discord identity cookie server-side, then reload so /b re-runs - \\
  // - without the identity → the panel falls back to the sign-in state.                         - \\
  const do_logout = useCallback(async () => {

    try {
      await fetch(`/api/v3/r/${slug_token}/o/out`, { method: 'POST', credentials: 'same-origin' })
    } catch { /* ignore — reload anyway to drop the in-memory identity */ }
    window.location.reload()

  }, [slug_token])

  const on_copy = async (k: stored_key) => {

    const ok = await copy_to_clipboard(k.script_key)
    if (!ok) {
      set_err('Couldn\'t copy the key. Select it and copy manually.')
      return
    }
    set_err(null)
    set_copied_k(k.script_key)
    setTimeout(() => set_copied_k(prev => prev === k.script_key ? null : prev), 1500)

  }

  // - shared entrance preset for the page's motion elements: fade + rise + de-blur, or a plain   - \\
  // - fade when the visitor prefers reduced motion. pass a delay to cascade siblings.             - \\
  // - transform/opacity only — no filter:blur. blur entrances forced a repaint on the 50px        - \\
  // - backdrop-blur panel every frame (see learned FPS audit); y+opacity keeps the feel, GPU-cheap. - \\
  const rise = (delay = 0): MotionProps =>
    reduce_motion
      ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.25, delay } }
      : {
          initial   : { opacity: 0, y: 12 },
          animate    : { opacity: 1, y: 0 },
          transition : { duration: 0.55, delay, ease: [0.22, 1, 0.36, 1] },
        }

  // - tactile press/hover for the white pill CTAs; skipped under reduced motion. - \\
  const press = reduce_motion ? {} : { whileHover: { scale: 1.03 }, whileTap: { scale: 0.97 } }

  // - body - \\

  return (
    <div
      className={`relative isolate h-dvh w-full overflow-hidden ${__page} ${__t_head}`}
      style={{ '--font-sans': "'SF Pro', ui-sans-serif, system-ui, sans-serif", fontSynthesis: 'none', letterSpacing: '-0.5px' } as React.CSSProperties}
    >

      {/* SPLIT LAYOUT — Monet hero card (left) + content panel (right); stacks vertically on mobile. */}
      <div className="flex flex-col lg:flex-row h-full w-full">

        {/* LEFT HERO — the painting fills a rounded card. brand (top), greeting headline (middle), */}
        {/* legal links (bottom) sit on top of it in white with a soft shadow for legibility. */}
        <section
          style={__squircle}
          className="relative isolate shrink-0 w-full h-[34dvh] lg:h-auto lg:w-1/2 rounded-t-none rounded-b-[40px] lg:rounded-bl-none lg:rounded-tr-[52px] lg:rounded-br-[52px] overflow-hidden select-none"
        >
          {/* the painting is the LCP element; next/image ships it as webp/avif. */}
          <Image
            src={public_asset_path('/assets/content/reward.bg.png')}
            alt=""
            fill
            priority
            quality={85}
            sizes="(min-width: 1024px) 50vw, 100vw"
            className="object-cover pointer-events-none"
          />
          {/* scrim: none on light (keep the painting bright), a hair on dark for mood. */}
          <div className="absolute inset-0 bg-transparent rdark:bg-black/15 pointer-events-none" />

          <div className="relative z-10 flex h-full flex-col p-7 sm:p-9 lg:p-12">
            {/* brand (left) + theme toggle (top-right of the painting) */}
            <motion.div {...rise(0.1)} className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3" style={__photo_text_shadow}>
                <AegisLogo className="w-5 h-6 sm:w-6 sm:h-7 text-white shrink-0" />
                <span className="text-[16px] sm:text-[19px] font-medium text-white whitespace-nowrap">
                  Lua Aegis - Ad Reward
                </span>
              </div>
              <ThemeToggle className="shrink-0" />
            </motion.div>

            {/* greeting headline — name shows once signed in; otherwise the greeting stands alone. */}
            <motion.h1
              {...rise(0.18)}
              suppressHydrationWarning
              style={__photo_text_shadow}
              className="mt-12 lg:mt-[20%] max-w-full break-words text-[34px] sm:text-[44px] lg:text-[58px] leading-[1.04] font-medium text-white tracking-[-2px]"
            >
              {signed_in && boot?.discord_user
                ? <>{greeting},<br />{boot.discord_user.username}.</>
                : <>{greeting}.</>}
            </motion.h1>

            {/* legal */}
            <motion.div {...rise(0.26)} className="mt-auto flex items-center gap-6 text-[14px] sm:text-[15px]" style={__photo_text_shadow}>
              <button onClick={() => set_legal_view('terms')} className="text-white/85 hover:text-white transition-colors">Terms of Service</button>
              <button onClick={() => set_legal_view('privacy')} className="text-white/85 hover:text-white transition-colors">Privacy Policy</button>
            </motion.div>
          </div>
        </section>

        {/* RIGHT PANEL — the state machine. each state owns its padding; this column just fills height. */}
        {/* keyed by state so the panel slides in on each transition. overflow-hidden clips the slide; */}
        {/* the account Popover is portaled, so it isn't affected. */}
        <section className="flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden">
          <AnimatePresence mode="wait">
          <motion.div
            key={not_found ? 'notfound' : legal_view ? `legal-${legal_view}` : flow_error ? 'flowerr' : bypass_detected ? 'bypass' : adblock_detected ? 'adblock' : checkpoint_done ? 'cpdone' : verify_open ? 'verify' : privacy_open ? 'privacy' : incognito_block_open ? 'incognito' : blocked ? 'block' : result_open ? 'result' : loading ? 'loading' : needs_discord ? 'signin' : show_server_step ? 'servergate' : 'main'}
            className="flex flex-1 min-h-0 flex-col"
            initial={reduce_motion ? { opacity: 0 } : { opacity: 0, x: 22, scale: 0.985 }}
            animate={reduce_motion ? { opacity: 1 } : { opacity: 1, x: 0, scale: 1 }}
            exit={reduce_motion ? { opacity: 0 } : { opacity: 0, x: -16, scale: 0.99 }}
            transition={{ duration: reduce_motion ? 0.2 : 0.55, ease: [0.16, 1, 0.3, 1] }}
          >
          {not_found ? (
            <div className="flex-1 flex flex-col justify-center px-9 sm:px-14">
              {/* file-not-found glyph (inline; Solar's file marks differ from the Figma). */}
              <svg width="48" height="48" viewBox="0 0 24 24" fill="none" aria-hidden className={`${__t_head} opacity-90`}>
                <path fill="currentColor" d="M6 2.75A2.25 2.25 0 0 0 3.75 5v14A2.25 2.25 0 0 0 6 21.25h12A2.25 2.25 0 0 0 20.25 19V8.5L14.5 2.75z" />
                <path fill="currentColor" fillOpacity="0.5" d="M14.25 3v4.5A1.5 1.5 0 0 0 15.75 9h4.4z" />
                <path className="stroke-white rdark:stroke-[#0e0e0e]" strokeWidth="1.8" strokeLinecap="round" d="m6.8 14.4 2.7 2.7m0-2.7-2.7 2.7" />
              </svg>
              <h1 className={`mt-4 text-[20px] sm:text-[24px] font-medium ${__t_head} tracking-[-1px]`}>Reward not found!</h1>
              <p className={`mt-2 text-[15px] sm:text-[17px] ${__t_sub} max-w-[420px]`}>
                We couldn&apos;t find this reward in our database. Check the URL or ask the reward owner.
              </p>
            </div>
          ) : legal_view ? (
            <div className="flex-1 flex flex-col min-h-0 px-9 sm:px-12 pt-9 sm:pt-12 pb-7">
              {/* in-panel legal viewer opened from the footer links — same chrome as the privacy gate. */}
              <ScrollShadow hideScrollBar className="flex-1 min-h-0">
                <LegalDocBody doc={legal_view === 'privacy' ? pp : tos} />
              </ScrollShadow>
              <div className="shrink-0 flex justify-end pt-4">
                <motion.button onClick={() => set_legal_view(null)} {...press} className={`rounded-full ${__pill} px-9 py-2.5 text-[15px] font-medium transition-colors ${__ease}`}>Back</motion.button>
              </div>
            </div>
          ) : flow_error ? (
            <div className="flex-1 flex flex-col justify-center px-9 sm:px-14">
              <DangerCircle size={50} color="currentColor" weight="Bold" className={`${__t_head} opacity-80`} aria-hidden />
              <h1 className={`mt-4 text-[20px] sm:text-[24px] font-medium ${__t_head} tracking-[-1px]`}>{flow_title}</h1>
              <p className={`mt-2 text-[15px] sm:text-[17px] ${__t_sub} max-w-[420px]`}>{flow_error}</p>
              <motion.button
                onClick={() => window.location.reload()}
                {...press}
                className={`mt-7 w-fit rounded-full ${__pill} px-9 py-3 text-[15px] font-medium transition-colors ${__ease}`}
              >
                Start over
              </motion.button>
            </div>
          ) : bypass_detected ? (
            <div className="flex-1 flex flex-col justify-center px-9 sm:px-14">
              <ConfoundedSquare size={50} color="currentColor" weight="Bold" className={__t_sub} aria-hidden />
              <h1 className={`mt-4 text-[20px] sm:text-[24px] font-medium ${__t_head} tracking-[-1px]`}>Bypassing Detected!</h1>
              <p className="mt-2 text-[15px] sm:text-[17px] text-[#8d8d8d] rdark:text-white/50 max-w-[420px]">
                You got flagged for bypassing. If you think this is a mistake, let us know!
              </p>
            </div>
          ) : adblock_detected ? (
            <div className="flex-1 flex flex-col justify-center px-9 sm:px-14">
              <ConfoundedSquare size={50} color="currentColor" weight="Bold" className={__t_sub} aria-hidden />
              <h1 className={`mt-4 text-[20px] sm:text-[24px] font-medium ${__t_head} tracking-[-1px]`}>Ad Block Detected!</h1>
              <p className="mt-2 text-[15px] sm:text-[17px] text-[#8d8d8d] rdark:text-white/50 max-w-[420px]">
                Turn off your ad blocker (or whitelist this page), then refresh to continue.
              </p>
              <motion.button
                onClick={() => window.location.reload()}
                {...press}
                className={`mt-7 w-fit rounded-full ${__pill} px-9 py-3 text-[15px] font-medium transition-colors ${__ease}`}
              >
                Refresh
              </motion.button>
            </div>
          ) : checkpoint_done ? (
            <div className="flex-1 flex flex-col justify-center px-9 sm:px-14">
              {/* check glyph in a muted circle — same treatment as the final-checkpoint success view. */}
              <SuccessCheckGlyph />
              <h1 className={`mt-4 text-[20px] sm:text-[24px] font-medium ${__t_head} tracking-[-1px]`}>Checkpoint {checkpoint_done.position} completed!</h1>
              <p className={`mt-2 text-[15px] sm:text-[17px] ${__t_sub} max-w-[420px]`}>Taking you to the next checkpoint…</p>
              {/* - tertiary line: only shown when the server attached the next provider name on the   - */}
              {/* - bounce URL. small + low-emphasis so it reads as a footnote, not a second subtitle.    - */}
              {/* - provider icon pulled from /assets/rewards/<provider>.reward.png via the lookup map.    - */}
              {/* - unknown providers omit the icon and just show the name.                                - */}
              {checkpoint_done.next_provider && (
                <p className={`mt-6 text-[12px] sm:text-[13px] ${__t_faint}`}>
                  Redirecting to next checkpoint ( <span className={`inline-flex items-center gap-1.5 ${__t_soft} align-middle`}>
                    {__provider_icons[checkpoint_done.next_provider] && (
                      <img
                        src    ={__provider_icons[checkpoint_done.next_provider]}
                        alt    =""
                        aria-hidden
                        className="w-3.5 h-3.5 rounded-[3px] object-cover"
                      />
                    )}
                    {checkpoint_done.next_provider}
                  </span> )
                </p>
              )}
            </div>
          ) : verify_open ? (
            <div className="flex-1 flex flex-col justify-center px-9 sm:px-14">
              <h1 className={`text-[20px] sm:text-[24px] font-medium ${__t_head} max-w-[460px] tracking-[-1px]`}>
                Complete the Human Verification
              </h1>
              {/* Turnstile mounts into this ref via the existing effect (gated on verify_open). */}
              <div className="mt-6 w-full max-w-[420px] min-h-[68px]">
                <div ref={turnstile_widget_ref} />
              </div>
              {err && <p className="mt-4 text-[13px] text-rose-500 rdark:text-rose-300/80">{err}</p>}
            </div>
          ) : privacy_open ? (
            <div className="flex-1 flex flex-col min-h-0 px-9 sm:px-12 pt-9 sm:pt-12 pb-7">
              {/* scrollable policy body; the Ok. button below stays fixed (it lives outside the scroller). */}
              <ScrollShadow hideScrollBar className="flex-1 min-h-0">
                <LegalDocBody doc={pp} />
              </ScrollShadow>
              <div className="shrink-0 flex justify-end pt-4">
                <motion.button onClick={accept_privacy} {...press} className={`rounded-full ${__pill} px-9 py-2.5 text-[15px] font-medium transition-colors ${__ease}`}>Ok.</motion.button>
              </div>
            </div>
          ) : incognito_block_open ? (
            <div className="flex-1 flex flex-col justify-center px-9 sm:px-14">
              {/* incognito glyph (hat + glasses) — Solar has none, so inline like the Discord mark. */}
              <svg width="50" height="50" viewBox="0 0 24 24" fill="currentColor" aria-hidden className={__t_head}>
                <path d="M7.7 9.3l.8-3C8.8 5 9.7 4.3 11 4.3h2c1.3 0 2.2.7 2.5 2l.8 3z" />
                <rect x="3.5" y="9.4" width="17" height="1.7" rx="0.85" />
                <circle cx="7.8" cy="15" r="2.9" />
                <circle cx="16.2" cy="15" r="2.9" />
                <rect x="10.4" y="14" width="3.2" height="1.5" rx="0.75" />
              </svg>
              <h1 className={`mt-4 text-[20px] sm:text-[24px] font-medium ${__t_head} tracking-[-1px]`}>Open this in a regular tab!</h1>
              <p className="mt-2 text-[15px] sm:text-[17px] text-[#8d8d8d] rdark:text-white/50 max-w-[420px]">
                This reward can&apos;t run in a private or incognito window. Switch to a normal tab and reload to continue.
              </p>
            </div>
          ) : blocked ? (
            <div className="flex-1 flex flex-col justify-center px-9 sm:px-14">
              <ConfoundedSquare size={50} color="currentColor" weight="Bold" className={`${__t_head} opacity-80`} aria-hidden />
              <h1 className={`mt-4 text-[20px] sm:text-[24px] font-medium ${__t_head} tracking-[-1px]`}>{blocked.kind === 'browser' ? 'Browser Blocked!' : 'Country Blocked!'}</h1>
              <p className="mt-2 text-[15px] sm:text-[17px] text-[#8d8d8d] rdark:text-white/50 max-w-[420px]">
                {blocked.kind === 'browser'
                  ? <>This browser{blocked.name ? <> (<span className="text-[#4a4a4a] rdark:text-white/70">{blocked.name}</span>)</> : ''} is blocked by this reward&apos;s owner. Switch to a different browser to continue.</>
                  : "This reward isn't available in your region — the owner has blocked it where you are."}
              </p>
            </div>
          ) : blacklisted ? (
            <div className="flex-1 flex flex-col justify-center px-9 sm:px-14">
              <ConfoundedSquare size={50} color="currentColor" weight="Bold" className={`${__t_head} opacity-80`} aria-hidden />
              <h1 className={`mt-4 text-[20px] sm:text-[24px] font-medium ${__t_head} tracking-[-1px]`}>Blacklisted{blacklisted.hours > 0 ? ` for ${blacklisted.hours} Hour${blacklisted.hours === 1 ? '' : 's'}` : ''}!</h1>
              <p className="mt-2 text-[15px] sm:text-[17px] text-[#8d8d8d] rdark:text-white/50 max-w-[420px]">
                You&apos;re blacklisted{blacklisted.hours > 0 ? ` for ${blacklisted.hours} hour${blacklisted.hours === 1 ? '' : 's'}` : ''}{blacklisted.reason ? <> due to <span className="text-[#4a4a4a] rdark:text-white/70">‘{blacklisted.reason}’</span> activity</> : ''}.
              </p>
            </div>
          ) : result_open ? (
            <div className="flex-1 flex flex-col justify-center px-9 sm:px-14">
              {result_phase === 'error' ? (
                <>
                  <DangerCircle size={50} color="currentColor" weight="Bold" className={`${__t_head} opacity-80`} aria-hidden />
                  <h1 className={`mt-4 text-[20px] sm:text-[24px] font-medium ${__t_head} tracking-[-1px]`}>Couldn&apos;t issue your key</h1>
                  <p className="mt-2 text-[15px] sm:text-[17px] text-[#8d8d8d] rdark:text-white/50 max-w-[420px]">{result_err ?? 'Something went wrong. Reload and try again.'}</p>
                  <div className="mt-6 flex flex-wrap items-center gap-2">
                    {result_code === 'DISCORD_SERVER_REQUIRED' && boot?.discord_server_invite && (
                      <motion.a
                        href     ={boot.discord_server_invite}
                        target   ="_blank"
                        rel      ="noopener noreferrer"
                        {...press}
                        className={`inline-flex items-center gap-2 rounded-full ${__pill} px-5 py-2.5 text-[14px] font-medium transition-colors ${__ease}`}
                      >
                        Join Server
                        <ArrowRight size={14} color="currentColor" weight="Linear" aria-hidden />
                      </motion.a>
                    )}
                    <button
                      type    ="button"
                      onClick ={() => do_finish(null)}
                      className={`inline-flex items-center gap-2 rounded-full ${__pill_soft} px-5 py-2.5 text-[14px] font-medium transition-colors ${__ease}`}
                    >
                      Try Again
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {/* check glyph in a muted circle (Figma checkpoint-complete frame). */}
                  <SuccessCheckGlyph />
                  <h1 className={`mt-4 text-[20px] sm:text-[24px] font-medium ${__t_head} tracking-[-1px]`}>Checkpoint completed!</h1>
                  <p className="mt-2 text-[15px] sm:text-[17px] text-[#8d8d8d] rdark:text-white/50 max-w-[420px]">You can continue in a second.</p>
                </>
              )}
            </div>
          ) : loading ? (
            <div className="flex-1 flex items-center justify-center">
              <DotLoader />
            </div>
          ) : needs_discord ? (
            <div className="flex-1 flex flex-col justify-center px-9 sm:px-14">
              <h1 className={`text-[22px] sm:text-[27px] font-medium ${__t_head}`}>Sign in first</h1>
              <p className="mt-2 text-[15px] sm:text-[17px] text-[#8d8d8d] rdark:text-white/50 max-w-[420px]">
                {boot?.require_discord_server
                  ? 'Two quick steps and the reward is yours.'
                  : 'You need to log in first to claim this reward.'}
              </p>
              {boot?.require_discord_server && (
                <div className="mt-4 space-y-2">
                  <div className="flex items-center gap-2.5 text-[14px] sm:text-[15px] text-[#4a4a4a] rdark:text-white/75">
                    <span className="grid place-items-center w-5 h-5 rounded-full bg-black/[0.06] rdark:bg-white/15 text-[11px] font-medium text-[#1b1b1b] rdark:text-white/90 shrink-0">1</span>
                    Sign in with Discord
                  </div>
                  <div className="flex items-center gap-2.5 text-[14px] sm:text-[15px] text-[#9a9a9a] rdark:text-white/40">
                    <span className="grid place-items-center w-5 h-5 rounded-full bg-black/[0.04] rdark:bg-white/[0.08] text-[11px] font-medium text-[#8d8d8d] rdark:text-white/50 shrink-0">2</span>
                    Join {boot?.discord_server_name ?? 'the server'}
                  </div>
                </div>
              )}
              <motion.a
                href={boot?.oauth_start_url}
                {...press}
                className={`mt-7 inline-flex items-center gap-2.5 w-fit rounded-full ${__pill} pl-5 pr-6 py-3 text-[15px] font-medium transition-colors ${__ease}`}
              >
                <DiscordLogo size={20} />
                Sign in with Discord
              </motion.a>
              {err && <p className="mt-4 text-[13px] text-rose-500 rdark:text-rose-300/80">{err}</p>}
            </div>
          ) : show_server_step ? (
            <div className="flex-1 flex flex-col justify-center px-9 sm:px-14">
              {server_ok ? (
                /* success beat — same muted-circle check as checkpoint_done / result success; */
                /* auto-advances to Get Key once just_verified clears (~1.6s).                  */
                <>
                  <SuccessCheckGlyph />
                  <h1 className={`mt-4 text-[20px] sm:text-[24px] font-medium ${__t_head} tracking-[-1px]`}>You&apos;re in</h1>
                  <p className="mt-2 text-[15px] sm:text-[17px] text-[#8d8d8d] rdark:text-white/50 max-w-[420px]">Taking you to your key…</p>
                </>
              ) : !checked_once ? (
                /* first silent membership probe still in flight — a brief beat so existing members */
                /* never flash the Join step before the panel jumps straight to Get Key for them.  */
                <div className="flex flex-col items-center justify-center gap-4 py-6">
                  <DotLoader />
                  <p className={`text-[14px] ${__t_sub}`}>Checking your membership…</p>
                </div>
              ) : (
                /* the gate, promoted to a full panel step ahead of the Get Key view. */
                <>
                  {/* server icon sits inline right after the server name, sized to the heading text. */}
                  <h1 className={`text-[22px] sm:text-[27px] font-medium ${__t_head} tracking-[-1px]`}>
                    {gate_title_lead}
                    <span className="whitespace-nowrap">
                      {__gate_srv}
                      {boot?.discord_server_icon_url ? (
                        <img
                          src      ={boot.discord_server_icon_url}
                          alt      =""
                          aria-hidden
                          className="inline-block align-[-0.15em] ml-2 h-[1em] w-[1em] rounded-md object-cover ring-1 ring-black/10 rdark:ring-white/10"
                        />
                      ) : (
                        <span className="inline-grid place-items-center align-[-0.15em] ml-2 h-[1em] w-[1em] rounded-md bg-black/[0.06] rdark:bg-white/10 text-[0.55em] font-medium text-[#4a4a4a] rdark:text-white/80">
                          {(boot?.discord_server_name ?? 'S').slice(0, 1).toUpperCase()}
                        </span>
                      )}
                    </span>
                    {gate_title_trail}
                  </h1>
                  <p className="mt-2 text-[15px] sm:text-[17px] text-[#8d8d8d] rdark:text-white/50 max-w-[440px]">{gate_sub}</p>

                  <div className="mt-7 flex flex-col sm:flex-row gap-2.5">
                    {boot?.discord_server_invite && (
                      <motion.a
                        href     ={boot.discord_server_invite}
                        target   ="_blank"
                        rel      ="noopener noreferrer"
                        {...press}
                        className={`inline-flex items-center justify-center gap-2 rounded-full ${__pill} px-6 py-3 text-[15px] font-medium transition-colors ${__ease}`}
                      >
                        Join Server
                        <ArrowRight size={15} color="currentColor" weight="Linear" aria-hidden />
                      </motion.a>
                    )}
                    <button
                      type     ="button"
                      onClick  ={() => check_membership({ manual: true })}
                      disabled ={verify_state === 'checking'}
                      className={`inline-flex items-center justify-center gap-2 rounded-full ${__pill_soft} border border-black/10 rdark:border-white/10 px-6 py-3 text-[15px] font-medium disabled:opacity-60 transition-colors ${__ease}`}
                    >
                      {verify_state === 'checking' ? (
                        <>
                          <span className="w-3.5 h-3.5 rounded-full border-2 border-black/30 border-t-black rdark:border-white/30 rdark:border-t-white animate-spin" aria-hidden />
                          Checking…
                        </>
                      ) : needs_tag && !needs_join ? "I've done it — verify" : "I've joined — verify"}
                    </button>
                  </div>

                  <AnimatePresence mode="wait">
                    {verify_state === 'need_join' && (
                      <motion.p
                        key       ="need_join"
                        initial   ={{ opacity: 0, y: -3 }}
                        animate   ={{ opacity: 1, y: 0 }}
                        exit      ={{ opacity: 0 }}
                        className ="mt-4 text-[13px] text-amber-600 rdark:text-amber-300/85"
                      >
                        We don&apos;t see you in {boot?.discord_server_name ?? 'the server'} yet — make sure you joined, then verify again.
                      </motion.p>
                    )}
                    {verify_state === 'need_tag' && (
                      <motion.p
                        key       ="need_tag"
                        initial   ={{ opacity: 0, y: -3 }}
                        animate   ={{ opacity: 1, y: 0 }}
                        exit      ={{ opacity: 0 }}
                        className ="mt-4 text-[13px] text-amber-600 rdark:text-amber-300/85"
                      >
                        Not wearing {boot?.discord_server_name ?? 'the server'}&apos;s tag yet — equip it on your Discord profile, then verify again.
                      </motion.p>
                    )}
                    {verify_state === 'unavailable' && (
                      <motion.p
                        key       ="unavail"
                        initial   ={{ opacity: 0, y: -3 }}
                        animate   ={{ opacity: 1, y: 0 }}
                        exit      ={{ opacity: 0 }}
                        className ="mt-4 text-[13px] text-rose-500 rdark:text-rose-300/80"
                      >
                        Couldn&apos;t verify your membership right now. Try again in a moment.
                      </motion.p>
                    )}
                  </AnimatePresence>

                  {err && <p className="mt-4 text-[13px] text-rose-500 rdark:text-rose-300/80">{err}</p>}
                </>
              )}
            </div>
          ) : (
            <>
              {/* PANEL HEADER */}
              <div className="relative z-10 shrink-0 px-9 sm:px-14 pt-9 sm:pt-12">
                {loading ? (
                  <div className="space-y-2.5">
                    <div className="h-7 w-56 rounded-lg bg-black/[0.06] rdark:bg-white/10 animate-pulse" />
                    <div className="h-4 w-40 rounded-md bg-black/[0.06] rdark:bg-white/10 animate-pulse" />
                  </div>
                ) : (
                  <>
                    <motion.h1 {...rise(0.05)} className={`text-[24px] sm:text-[30px] font-medium ${__t_head} truncate tracking-[-1px]`}>
                      Get Key for {boot?.reward_name ?? 'Reward'}
                    </motion.h1>
                    <motion.p {...rise(0.13)} className="mt-1.5 text-[16px] sm:text-[18px] text-[#8d8d8d] rdark:text-white/55 truncate">
                      {signed_in && boot?.discord_user
                        ? <>Signed in as {boot.discord_user.username}</>
                        : (boot?.project_name ?? ' ')}
                    </motion.p>
                  </>
                )}
              </div>

              {/* PANEL BODY — scrollable. nothing here uses backdrop-blur (scroll-repaint cost). */}
              <div className="relative z-10 flex-1 min-h-0 overflow-y-auto scrollbar-hide px-9 sm:px-14 py-6">

                {/* LOADING */}
                {loading && (
                  <div className="h-full flex flex-col justify-center gap-2.5">
                    {[0, 1].map(i => (
                      <div key={i} style={__squircle} className={`rounded-2xl ${__inset} px-4 py-3.5 flex items-center gap-3`}>
                        <div className="h-3.5 flex-1 rounded-md bg-black/[0.06] rdark:bg-white/10 animate-pulse" />
                        <div className="h-3.5 w-16 rounded-md bg-black/[0.06] rdark:bg-white/10 animate-pulse" />
                        <div className="h-4 w-14 rounded-lg bg-black/[0.06] rdark:bg-white/10 animate-pulse" />
                      </div>
                    ))}
                  </div>
                )}

                {/* EMPTY */}
                {!loading && visible_keys.length === 0 && (
                  <div className="h-full min-h-[220px] flex items-center justify-center">
                    <div className="flex flex-col items-start">
                      <motion.div {...rise(0.05)}>
                        <Gift size={38} color="currentColor" weight="Bold" className={__t_head} aria-hidden />
                      </motion.div>
                      <motion.p {...rise(0.13)} className={`mt-4 text-[16px] sm:text-[18px] ${__t_head}`}>No keys yet. Press Start to earn one.</motion.p>
                      {err && <p className="mt-3 text-[13px] text-rose-500 rdark:text-rose-300/80">{err}</p>}
                    </div>
                  </div>
                )}

                {/* WITH KEYS — HeroUI Table, made transparent for the dark glass panel. */}
                {!loading && visible_keys.length > 0 && (
                  <>
                    {err && <p className="pb-2 text-[13px] text-rose-500 rdark:text-rose-300/80">{err}</p>}
                    <Table
                      aria-label="Your reward keys"
                      className="reward-keys-table [&_table]:bg-transparent [&_th]:bg-transparent [&_th]:text-[#8d8d8d] rdark:[&_th]:text-white/45 [&_th]:font-normal [&_th]:text-[12px] [&_th]:normal-case [&_td]:align-middle [&_td]:border-black/[0.06] rdark:[&_td]:border-white/[0.06] [&_tr]:bg-transparent"
                    >
                      <Table.ScrollContainer>
                        <Table.Content aria-label="Your keys">
                          <Table.Header>
                            <Table.Column id="key" isRowHeader className="whitespace-nowrap">Key</Table.Column>
                            <Table.Column id="time_left" className="whitespace-nowrap">Time left</Table.Column>
                            <Table.Column id="status" className="whitespace-nowrap">Status</Table.Column>
                            <Table.Column id="actions" className="whitespace-nowrap text-right">Actions</Table.Column>
                          </Table.Header>
                          <Table.Body>
                            {visible_keys.map(k => {
                              const remaining = k.expires_at === 0 ? Infinity : k.expires_at - now_s
                              const active = remaining > 0
                              const copied = copied_k === k.script_key
                              const can_extend = active && boot?.allow_extend === true
                              const dur_label = boot && boot.reward_duration_s > 0
                                ? `+${fmt_remaining(boot.reward_duration_s)}`
                                : '+ extend'
                              return (
                                <Table.Row key={k.script_key} id={k.script_key}>
                                  <Table.Cell>
                                    <CopyKeyButton
                                      script_key={k.script_key}
                                      copied     ={copied}
                                      on_copy    ={() => on_copy(k)}
                                    />
                                  </Table.Cell>
                                  <Table.Cell>
                                    <span className={`text-[13px] tabular-nums ${active ? 'text-[#4a4a4a] rdark:text-white/70' : 'text-[#b0b0b0] rdark:text-white/35'}`}>
                                      {remaining === Infinity ? 'Perpetual' : fmt_remaining(remaining)}
                                    </span>
                                  </Table.Cell>
                                  <Table.Cell>
                                    <Chip size="sm" variant="soft" color={active ? 'success' : 'default'}>
                                      {active ? 'Active' : 'Expired'}
                                    </Chip>
                                  </Table.Cell>
                                  <Table.Cell>
                                    <div className="flex justify-end">
                                      {/* row action: expired → Renew (mint fresh), active + extendable → +duration (stack). */}
                                      <Button
                                        size="sm"
                                        variant="secondary"
                                        onPress={() => on_start(active ? 'extend' : 'new')}
                                        isDisabled={starting || !boot || verify_open || (active && !can_extend)}
                                      >
                                        {!active ? 'Renew' : dur_label}
                                      </Button>
                                    </div>
                                  </Table.Cell>
                                </Table.Row>
                              )
                            })}
                          </Table.Body>
                        </Table.Content>
                      </Table.ScrollContainer>
                    </Table>
                  </>
                )}

              </div>

              {/* COOLDOWN NOTICE — sits directly above the Start button and ticks down live. */}
              <AnimatePresence>
                {cooldown_remaining > 0 && (
                  <motion.div
                    key="cooldown"
                    initial={reduce_motion ? { opacity: 0 } : { opacity: 0, y: 6 }}
                    animate={reduce_motion ? { opacity: 1 } : { opacity: 1, y: 0 }}
                    exit={reduce_motion ? { opacity: 0 } : { opacity: 0, y: 4 }}
                    transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                    className="relative z-10 shrink-0 px-9 sm:px-14 pb-3"
                  >
                    <p className="text-[13px] text-rose-500 rdark:text-rose-300/80">
                      Cooldown active — try again in {fmt_duration_long(cooldown_remaining)}
                    </p>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* PANEL FOOTER — white Start pill (left) + discord chip (right), per Figma. */}
              <div className="relative z-10 shrink-0 px-9 sm:px-14 pb-9 sm:pb-12 flex items-center justify-between gap-4">
                {loading ? (
                  <div className="h-[52px] w-[136px] rounded-full bg-black/[0.06] rdark:bg-white/10 animate-pulse" />
                ) : (
                  <motion.button
                    layout
                    onClick   ={() => on_start('new')}
                    disabled  ={starting || !boot || verify_open}
                    transition={{ layout: { duration: reduce_motion ? 0 : 0.42, ease: [0.32, 0.72, 0, 1] } }}
                    className ={`relative inline-flex items-center justify-center overflow-hidden rounded-full ${__pill} px-8 py-3.5 text-[15px] sm:text-[16px] font-medium disabled:opacity-50 transition-colors ${__ease}`}
                  >
                    {/* smooth label swap — old text rolls up + out, new text rolls up + in; the pill width eases to fit. */}
                    <AnimatePresence mode="popLayout" initial={false}>
                      <motion.span
                        key       ={starting ? 'redir' : 'start'}
                        initial   ={reduce_motion ? { opacity: 0 } : { y: '120%', opacity: 0 }}
                        animate   ={reduce_motion ? { opacity: 1 } : { y: '0%', opacity: 1 }}
                        exit      ={reduce_motion ? { opacity: 0 } : { y: '-120%', opacity: 0 }}
                        transition={{ duration: reduce_motion ? 0.15 : 0.34, ease: [0.32, 0.72, 0, 1] }}
                        className ="text-nowrap"
                      >
                        {starting ? 'Redirecting…' : 'Start'}
                      </motion.span>
                    </AnimatePresence>
                  </motion.button>
                )}

                {signed_in && boot?.discord_user && (
                  <Popover>
                    <Popover.Trigger>
                      <button
                        aria-label="Account menu"
                        className="flex items-center gap-2.5 min-w-0 cursor-pointer rounded-full transition hover:opacity-80 active:scale-[0.97]"
                      >
                        <div className="flex flex-col items-end min-w-0 leading-tight">
                          <span className={`text-[14px] sm:text-[16px] ${__t_faint} truncate max-w-[180px]`}>{greeting}</span>
                          <span className={`text-[13px] sm:text-[15px] ${__t_soft} truncate max-w-[180px]`}>{boot.discord_user.username}</span>
                        </div>
                        <img
                          src={normalise_discord_avatar(boot.discord_user.id, boot.discord_user.avatar) ?? discord_avatar_url(boot.discord_user.id, null)}
                          alt={boot.discord_user.username}
                          width={44}
                          height={44}
                          className="rounded-full shrink-0 ring-1 ring-black/10 rdark:ring-white/15"
                        />
                      </button>
                    </Popover.Trigger>
                    <Popover.Content placement="top end" aria-label="Account menu">
                      <div className="p-1 min-w-[10rem]">
                        <button
                          onClick={do_logout}
                          className="flex items-center gap-2 w-full px-3 py-2 rounded-lg text-[13px] text-danger hover:bg-foreground/[0.05] transition-colors"
                        >
                          Logout
                        </button>
                      </div>
                    </Popover.Content>
                  </Popover>
                )}
              </div>
            </>
          )}
          </motion.div>
          </AnimatePresence>
        </section>

      </div>
    </div>
  )

}
