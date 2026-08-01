'use client'

// - checkpoint modal — single shell used for BOTH create and edit (mode prop). same form, same  - \\
// - provider panels; create POSTs a new checkpoint, edit PUTs the existing one. the body is one  - \\
// - scrollable column; the underline tab bar is omitted so the modal stays compact. each provider - \\
// - gets a per-integration-model panel:                                                            - \\
// -   callback-hash  → Anti-Bypass token field + opaque /ads/callback/<...>/<...> URL panel        - \\
// -   postback       → API token field + per-owner /ads/postback/<...> URL panel                    - \\
// -   no-verify      → "Unverifiable — pays out on trust" badge (no token field)                     - \\
// -   experimental   → reduced UI + "Wire format unconfirmed" / "No public API docs" badge           - \\
// - the callback URL needs a finish_token that only exists after insert, so create mode shows a      - \\
// - short "available after you add it" note instead of the live URL.                                  - \\
import { useEffect, useMemo, useState }   from 'react'
import { AnimatePresence,
         motion,
         useReducedMotion }               from 'motion/react'
import { Modal as HuiModal,
         useOverlayState }                from '@hui-component/modal'
import { Button }                         from '@hui-component/button'
import { Input }                          from '@hui-component/input'
import { Switch }                         from '@hui-component/switch'
import { Dropdown, Label }                from '@hui-component/dropdown'
import { toast }                          from '@hui-component/toast'
import { Xmark }                          from '@gravity-ui/icons'
import { AltArrowDown,
         Copy,
         DangerCircle,
         InfoCircle,
         LinkRound,
         PenNewSquare,
         ShieldCheck }                    from '@solar-icons/react'
import { csrf_fetch, ads_url }            from '@/lib/utils'
import type { reward_provider }           from '@/models'

// !!! TYPES !!! \\

// - shape returned by POST .../checkpoints/<id>/selftest. mirrors selftest_result in            - \\
// - core/integrations/rewards/types.ts — keep the two in sync when adding a status.              - \\
interface selftest_check_row {
  id     : string
  label  : string
  status : 'pass' | 'warn' | 'fail'
  detail : string
}

interface selftest_response {
  provider: string
  ok      : boolean
  checks  : selftest_check_row[]
}

// - client-side ceiling for the connection test. the route probes third-party endpoints, so it needs - \\
// - a bound the ui owns rather than trusting every upstream to answer.                               - \\
const __selftest_timeout_ms = 20_000

// - connection-test motion. same springs as the reward modal's gate reveal so the two surfaces feel - \\
// - like one product. transforms and opacity only, never a css filter.                               - \\
const __test_reveal   = { type: 'spring' as const, stiffness: 480, damping: 30, mass: 0.7 }
const __test_collapse = { type: 'tween'  as const, duration: 0.16, ease: [0.4, 0, 1, 1] as const }
const __test_pop      = { type: 'spring' as const, stiffness: 600, damping: 17, mass: 0.6 }

// - each result row trails the one above it. the stagger is what makes a finished test read as an - \\
// - arriving answer rather than a layout jump.                                                     - \\
const __rows_stagger = {
  hidden : {},
  visible: { transition: { staggerChildren: 0.045, delayChildren: 0.04 } },
}

const __row_item = {
  hidden : { opacity: 0, y: -4 },
  visible: { opacity: 1, y: 0, transition: __test_reveal },
}

export interface edit_checkpoint_modal_checkpoint {
  id            : string
  reward_id     : string
  order         : number
  checkpoint    : string
  url           : string
  provider      : string
  provider_token: string
  finish_token  : string                                  // - 32-hex; second path segment of opaque /ads/callback URL - \\
  anti_bypass   : boolean
  flags         : Record<string, unknown>                 // - per-provider sub-flags (e.g. lootlabs_advanced) - \\
}

// - shared props between the two public wrappers. reward_start_token / postback_token / owner_id  - \\
// - drive the callback + postback URL panels exactly as before.                                    - \\
interface checkpoint_modal_common {
  state             : ReturnType<typeof useOverlayState>
  // - parent reward's start_token (32-hex). first path segment of the opaque callback URL    - \\
  // - we render for callback-hash providers (Linkvertise, Work.ink, Lockr.so). null skips     - \\
  // - the callback panel entirely.                                                             - \\
  reward_start_token: string | null
  // - per-owner Lootlabs postback URL slug. one URL for the whole account; null hides the    - \\
  // - postback panel.                                                                          - \\
  postback_token    : string | null
  owner_id          : string | undefined
  on_saved          : () => void | Promise<void>
}

export interface edit_checkpoint_modal_props extends checkpoint_modal_common {
  checkpoint: edit_checkpoint_modal_checkpoint | null
}

export interface create_checkpoint_modal_props extends checkpoint_modal_common {
  // - which reward the new checkpoint attaches to. null while no reward is targeted (modal closed). - \\
  reward_id: string | null
}

// - internal impl props: edit passes `checkpoint`, create passes `reward_id`. - \\
interface checkpoint_modal_props extends checkpoint_modal_common {
  mode      : 'create' | 'edit'
  checkpoint: edit_checkpoint_modal_checkpoint | null
  reward_id : string | null
}

// - dropdown list (edit). only providers with a working setup path live here. Shrtfly / ShrinkEarn / - \\
// - Rinku.pro / BstShrt were never finished (stub adapters with no real verification or owner-setup    - \\
// - story) and are hidden from new checkpoints. they remain in the reward_provider type union and      - \\
// - PROVIDER_ADAPTERS registry so legacy DB rows still render — the dropdown just won't offer them.     - \\
const __provider_options: { id: reward_provider; name: string }[] = [
  { id: 'Linkvertise', name: 'Linkvertise' },
  { id: 'Work.ink',    name: 'Work.ink'    },
  { id: 'Lootlabs',    name: 'Lootlabs'    },
  { id: 'Lockr.so',    name: 'Lockr'       },
  { id: 'Shrtfly',     name: 'ShrtFly'     },
  { id: 'ShortJambo',  name: 'ShortJambo'  },
  { id: 'Cuty.io',     name: 'Cuty.io'     },
  { id: 'ShrinkEarn',  name: 'ShrinkEarn'  },
]

// - create additionally offers Demo (dev-only auto-complete with no ad). edit hides it so an owner - \\
// - can't switch a live checkpoint onto the no-verify Demo adapter by mistake.                       - \\
const __create_provider_options: { id: reward_provider; name: string }[] = [
  ...__provider_options,
  { id: 'Demo', name: 'Demo (no ad, dev only)' },
]

// - retired integrations. their adapters never verified anything, so any checkpoint still on one  - \\
// - is dead: the callback answers PROVIDER_RETIRED and no key is ever issued. they are gone from   - \\
// - the dropdown, so this list exists only to explain an old row to its owner. mirrors             - \\
// - __retired_providers in core/integrations/rewards/index.ts.                                     - \\
const __retired_provider_ids: readonly string[] = ['Rinku.pro', 'BstShrt']

// !!! PROVIDER PANEL CONFIG (per integration model) !!! \\
// - drives which sub-panels render below the provider dropdown. classification comes from   - \\
// - /learned/skills/00-README.md.                                                              - \\

type provider_panel_mode = 'callback-hash' | 'postback' | 'no-verify' | 'experimental'

interface provider_panel_config {
  mode          : provider_panel_mode
  section_title : string
  toggle_label ?: string                                  // - label next to the toggle. defaults to "Anti-Bypass". - \\
  toggle_desc  ?: string                                  // - present when mode renders a toggle (callback-hash / postback) - \\
  token_label  ?: string                                  // - present when a token field renders - \\
  token_help   ?: string
  badge        ?: { text: string; tone: 'warn' | 'info' } // - present for no-verify + experimental modes - \\
  callback_panel: 'callback-url' | 'postback-url' | 'none'
}

const __provider_panel: Partial<Record<reward_provider, provider_panel_config>> = {
  Linkvertise: {
    mode          : 'callback-hash',
    section_title : 'Linkvertise Settings',
    toggle_desc   : 'Turn this on only for a Target-Link after enabling Anti-Bypass in Linkvertise. Paste-Links do not provide a completion hash.',
    token_label   : 'Anti-Bypass token',
    token_help    : 'Required when Anti-Bypass is on. Use the Publisher Anti-Bypass token with a Target-Link; Paste-Links cannot be verified.',
    callback_panel: 'callback-url',
  },
  'Work.ink': {
    mode          : 'callback-hash',
    section_title : 'Work.ink Settings',
    toggle_desc   : 'Keep this on so completions are verified. Work.ink fills in the {TOKEN} placeholder in the callback URL below.',
    token_label   : 'API key',
    token_help    : 'Optional — verification uses the token in the callback URL, so no API key is needed.',
    callback_panel: 'callback-url',
  },
  Lootlabs: {
    mode          : 'postback',
    section_title : 'Lootlabs Settings',
    // - the basic Redirect-API toggle was removed per P2.10 audit (trivially forgeable, no - \\
    // - real security). Only Advanced Anti Bypass (postback) is exposed. token_label still   - \\
    // - renders so the owner can paste their Lootlabs API token (currently unused for verify  - \\
    // - but reserved for future SDK-driven endpoints).                                          - \\
    token_label   : 'API token',
    token_help    : 'Optional. Copy from your Lootlabs panel under Profile Settings. Reserved for future features.',
    callback_panel: 'postback-url',
  },
  'Lockr.so': {
    // - experimental mode + no token_label = the body block (token field + helper text) skips     - \\
    // - rendering entirely. only the section header (title + badge) and the callback URL panel    - \\
    // - below render. Lockr is configured directly on lockr.net; we don't accept an API key.       - \\
    mode          : 'experimental',
    section_title : 'Lockr Settings',
    badge         : { text: '', tone: 'info' },
    callback_panel: 'callback-url',
  },
  // - GPL URL shorteners · trust-the-redirect (no provider verify API). two setup modes: paste an - \\
  // - API token to auto-generate the locked link, OR leave it blank and paste a short link whose  - \\
  // - destination is the callback URL shown below. anti-bypass runs upstream via the              - \\
  // - userscript_defense probes + velocity floor. mirrors Lockr's panel + an optional token.      - \\
  Shrtfly: {
    mode          : 'experimental',
    section_title : 'ShrtFly Settings',
    token_label   : 'API token',
    token_help    : 'Optional. Paste your ShrtFly API token to auto-create the link. Leave blank to paste a short link manually pointing at the callback URL below.',
    callback_panel: 'callback-url',
  },
  ShortJambo: {
    mode          : 'experimental',
    section_title : 'ShortJambo Settings',
    token_label   : 'API token',
    token_help    : 'Optional. Paste your ShortJambo API token to auto-create the link. Leave blank to paste a short link manually pointing at the callback URL below.',
    callback_panel: 'callback-url',
  },
  'Cuty.io': {
    mode          : 'experimental',
    section_title : 'Cuty.io Settings',
    token_label   : 'API token',
    token_help    : 'Optional. Paste your Cuty.io API token to auto-create the link. Leave blank to paste a short link manually pointing at the callback URL below.',
    callback_panel: 'callback-url',
  },
  ShrinkEarn: {
    mode          : 'experimental',
    section_title : 'ShrinkEarn Settings',
    token_label   : 'API token',
    token_help    : 'Optional. Paste your ShrinkEarn API token to auto-create the link. Leave blank to paste a short link manually pointing at the callback URL below.',
    callback_panel: 'callback-url',
  },
  Demo: {
    mode          : 'no-verify',
    section_title : 'Demo (no ad)',
    badge         : { text: 'Dev only — auto-completes without an ad', tone: 'warn' },
    callback_panel: 'none',
  },
}

// - small relative-time helper for the P2.11 postback diagnostic. seconds/minutes/hours/days. - \\
function __relative_time(iso: string): string {

  const diff_ms = Date.now() - new Date(iso).getTime()
  if (diff_ms < 0)             return 'just now'
  const s = Math.floor(diff_ms / 1000)
  if (s < 60)                  return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60)                  return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24)                  return `${h}h ago`
  const d = Math.floor(h / 24)
  return `${d}d ago`

}

// !!! CHECKPOINT MODAL (shared impl) !!! \\

/**
 * @description shared create/edit checkpoint modal. owns its own form state; resets on every open.
 *   edit populates from the `checkpoint` prop and PUTs to /checkpoints/<cp>; create starts blank and
 *   POSTs to /checkpoints. both send { name, url, provider, anti_bypass, provider_token, provider_flags }
 *   and refetch the parent on success.
 * @param {checkpoint_modal_props} props
 * @returns {JSX.Element}
 */
function CheckpointModal({
  state,
  mode,
  checkpoint,
  reward_id,
  reward_start_token,
  postback_token,
  owner_id,
  on_saved,
}: checkpoint_modal_props) {

  const [name,             set_name]             = useState('')
  const [url,              set_url]              = useState('')
  const [provider,         set_provider]         = useState<reward_provider | null>(null)
  const [anti_bypass,      set_anti_bypass]      = useState(true)
  const [provider_token,   set_provider_token]   = useState('')
  // - Lootlabs only: Advanced Anti Bypass toggle (Postback API). when off, the adapter is    - \\
  // - skipped entirely (basic-mode blob check was removed per P2.10 audit).                   - \\
  const [lootlabs_advanced, set_lootlabs_advanced] = useState(false)
  // - P2.11: latest postback diagnostic. ISO timestamp; null = never received any postback. - \\
  const [last_postback_at, set_last_postback_at] = useState<string | null>(null)
  const [saving,           set_saving]           = useState(false)
  const [copied,           set_copied]           = useState<'callback' | 'postback' | null>(null)
  // - provider connection test. null until the owner runs it; the result is per-open and never  - \\
  // - persisted, so a stale verdict can't outlive an edit to the token.                          - \\
  const [testing,          set_testing]          = useState(false)
  const [test_result,      set_test_result]      = useState<selftest_response | null>(null)
  // - honour the os setting: the same rows still appear, they just stop moving. - \\
  const reduce_motion = useReducedMotion()
  const rows_stagger  = reduce_motion ? { hidden: {}, visible: {} } : __rows_stagger
  const row_item      = reduce_motion ? { hidden: { opacity: 1 }, visible: { opacity: 1 } } : __row_item

  // - the reward this checkpoint belongs to. edit derives it from the checkpoint; create takes  - \\
  // - the targeted reward_id prop.                                                                - \\
  const effective_reward_id = mode === 'edit' ? (checkpoint?.reward_id ?? null) : reward_id

  // - create requires a real link for ad providers (Demo auto-redirects, so it stays optional). - \\
  const url_required = provider !== 'Demo'

  // - the connection test probes what is STORED. while the form differs from the saved row its    - \\
  // - verdict would describe values the owner can no longer see on screen, which is worse than no - \\
  // - verdict at all. so the whole card only exists while the form matches the saved checkpoint.  - \\
  const is_saved_state = mode === 'edit'
                         && checkpoint != null
                         && name              === checkpoint.checkpoint
                         && url               === checkpoint.url
                         && provider          === (checkpoint.provider as reward_provider)
                         && anti_bypass       === checkpoint.anti_bypass
                         && provider_token    === (checkpoint.provider_token ?? '')
                         && lootlabs_advanced === (checkpoint.flags?.lootlabs_advanced === true)

  // - reset on every open. edit hydrates from the checkpoint + target change; create blanks out. - \\
  useEffect(() => {

    if (!state.isOpen) return

    if (mode === 'edit') {
      if (!checkpoint) return
      set_name             (checkpoint.checkpoint)
      set_url              (checkpoint.url)
      set_provider         ((checkpoint.provider as reward_provider) ?? null)
      set_anti_bypass      (checkpoint.anti_bypass)
      set_provider_token   (checkpoint.provider_token ?? '')
      set_lootlabs_advanced(checkpoint.flags?.lootlabs_advanced === true)
    } else {
      set_name             ('')
      set_url              ('')
      set_provider         (null)
      set_anti_bypass      (true)
      set_provider_token   ('')
      set_lootlabs_advanced(false)
    }
    set_last_postback_at (null)
    set_copied           (null)
    set_test_result      (null)
    set_testing          (false)

  }, [state.isOpen, checkpoint, mode])

  // - P2.11: postback diagnostic — fetch the latest received postback so the owner can confirm  - \\
  // - their Lootlabs Postback URL is actually wired into the provider dashboard. only runs for   - \\
  // - Lootlabs with Advanced toggle on (the only postback-mode provider today).                    - \\
  useEffect(() => {

    if (!state.isOpen)               return
    if (!owner_id)                   return
    if (provider !== 'Lootlabs')     return
    if (!lootlabs_advanced)          return

    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch(`/api/v3/rewards/${owner_id}/postbacks?limit=20`)
        if (!res.ok)                 return
        const json = await res.json() as { success: boolean; data?: { rows: { provider: string; created_at: string }[] } }
        if (!json.success || !json.data) return
        const latest = json.data.rows.find(r => r.provider === 'Lootlabs')
        if (cancelled) return
        set_last_postback_at(latest?.created_at ?? null)
      } catch { /* fetch failure is non-fatal — diagnostic is best-effort */ }
    })()
    return () => { cancelled = true }

  }, [state.isOpen, owner_id, provider, lootlabs_advanced])

  // - run the provider connection test for the saved checkpoint. edit-only: create has no row to  - \\
  // - test against yet. the result reflects what is PERSISTED, so an unsaved token edit is not     - \\
  // - what gets probed — the copy below says so.                                                   - \\
  const on_selftest = async () => {

    if (!owner_id || !effective_reward_id || !checkpoint) return

    set_testing(true)
    set_test_result(null)
    try {
      const res  = await csrf_fetch(
        `/api/v3/rewards/${owner_id}/${effective_reward_id}/checkpoints/${checkpoint.id}/selftest`,
        // - own abort budget. the route probes third-party endpoints, so a stalled upstream would - \\
        // - otherwise leave the button reading 'Testing...' forever with nothing to act on.       - \\
        { method: 'POST', signal: AbortSignal.timeout(__selftest_timeout_ms) },
      )
      const json = await res.json() as { success: boolean; data?: selftest_response; error?: string }
      if (!res.ok || !json.success || !json.data) {
        toast.danger(json.error ?? 'The connection test could not run')
        return
      }
      set_test_result(json.data)
    } catch (e) {
      toast.danger((e as Error)?.name === 'TimeoutError'
        ? 'The connection test timed out. The provider or our verification service is not answering.'
        : 'The connection test could not run')
    } finally {
      set_testing(false)
    }

  }

  // - a saved checkpoint has nothing left for the owner to decide before the test can run, so run it - \\
  // - on open instead of waiting for a click. the moment the form drifts from the saved row the old  - \\
  // - verdict is discarded, and it re-runs by itself once the form matches storage again.             - \\
  useEffect(() => {

    if (!state.isOpen)   return
    if (!checkpoint?.id) return

    if (!is_saved_state) {
      set_test_result(null)
      return
    }
    void on_selftest()

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.isOpen, checkpoint?.id, is_saved_state])

  // - opaque callback URL: /ads/callback/<reward.start_token>/<checkpoint.finish_token>.  - \\
  // - both segments are 32-hex generated at insert time (~128 bits entropy each). create   - \\
  // - has no finish_token yet, so this is empty there (we show a note instead).            - \\
  // - PR-2: /ads/* now lives on ads.luaegis.net. ads_url() prepends NEXT_PUBLIC_ADS_URL    - \\
  // - in prod (returns relative path in dev/single-host) so the owner copies a URL the      - \\
  // - reward provider can actually reach.                                                    - \\
  const callback_url = useMemo(() => {

    if (!reward_start_token || !checkpoint?.finish_token) return ''
    if (typeof window === 'undefined')                    return ''
    const __path = `/ads/callback/${reward_start_token}/${checkpoint.finish_token}`
    const __abs  = ads_url(__path)
    // - if ads_url returned a relative path (dev / unset env), prepend window.location.origin so - \\
    // - the owner still gets an absolute URL to paste — the provider needs absolute.              - \\
    const __base = __abs.startsWith('http') ? __abs : `${window.location.origin}${__abs}`
    // - Work.ink only sends the verification token when the destination URL carries the literal   - \\
    // - {TOKEN} placeholder (work.ink replaces it on completion). without it the callback arrives  - \\
    // - tokenless and anti-bypass verify always fails. Linkvertise / Lockr / GPL shorteners don't - \\
    // - need it (Linkvertise auto-appends its own ?hash=), so they keep the bare URL.             - \\
    return provider === 'Work.ink' ? `${__base}?token={TOKEN}` : __base

  }, [reward_start_token, checkpoint?.finish_token, provider])

  // - Lootlabs Postback URL the owner pastes into their Advanced tab. trailing query string is - \\
  // - Lootlabs's macro syntax — they substitute {CLICK_ID} / {IP} / {UNIQUE_ID} server-side at   - \\
  // - firing time. without these macros the postback arrives with no payload and verify_via_     - \\
  // - postback can't match the click row.                                                         - \\
  // -                                                                                              - \\
  // - origin priority: NEXT_PUBLIC_PUBLIC_URL (Cloudflare Tunnel override) → NEXT_PUBLIC_ADS_URL   - \\
  // - via ads_url() → window.location.origin. Lootlabs fires postback from public internet, so a   - \\
  // - LAN IP here silently fails — owner copies the URL but Lootlabs can never reach it.            - \\
  const postback_url = useMemo(() => {

    if (!postback_token)                  return ''
    if (typeof window === 'undefined')    return ''
    const public_url = (process.env.NEXT_PUBLIC_PUBLIC_URL ?? '').replace(/\/$/, '')
    const __ads_abs  = ads_url(`/ads/postback/${postback_token}`)
    // - public_url override wins (legacy Cloudflare Tunnel setup). otherwise prefer ads_url's      - \\
    // - absolute form; fall back to window.location.origin only when ads env is also unset.         - \\
    const url = public_url
      ? `${public_url}/ads/postback/${postback_token}`
      : (__ads_abs.startsWith('http') ? __ads_abs : `${window.location.origin}${__ads_abs}`)
    return `${url}?click_id={CLICK_ID}&ip={IP}&unique_id={UNIQUE_ID}`

  }, [postback_token])

  const on_copy = async (which: 'callback' | 'postback', value: string) => {

    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      set_copied(which)
      setTimeout(() => set_copied(prev => prev === which ? null : prev), 1500)
    } catch { /* secure-context only */ }

  }

  const handle_save = async () => {

    if (!owner_id || !effective_reward_id || !name.trim() || !provider) return
    if (url_required && !url.trim()) return
    set_saving(true)
    try {
      // - per-provider flags: today only Lootlabs uses one (lootlabs_advanced). edit preserves any - \\
      // - other flags already on the checkpoint so we don't accidentally wipe future fields; create - \\
      // - starts from an empty object.                                                               - \\
      const provider_flags = mode === 'edit' ? { ...(checkpoint?.flags ?? {}) } : {}
      if (provider === 'Lootlabs') {
        (provider_flags as Record<string, unknown>).lootlabs_advanced = lootlabs_advanced
      }

      // - P0.1: no-verify providers (Shrtfly / ShrinkEarn / Rinku.pro) have a stub adapter   - \\
      // - that returns false from verify_completion. if anti_bypass stays true (the default   - \\
      // - on create), every visitor flow hard-blocks. force false on save so the controller's - \\
      // - should_verify check is bypassed → adapter never runs → trust the redirect.           - \\
      // -                                                                                       - \\
      // - Lootlabs: anti_bypass IS the Basic Anti Bypass (Redirect API / URL Encryptor) toggle.  - \\
      // - we no longer force it to false — it independently controls whether the server pre-     - \\
      // - encrypts our /ads/callback as the destination. lootlabs_advanced controls Postback API. - \\
      const __panel_mode = __provider_panel[provider]?.mode
      const effective_anti_bypass = __panel_mode === 'no-verify'
        ? false
        : anti_bypass

      const endpoint = mode === 'edit'
        ? `/api/v3/rewards/${owner_id}/${effective_reward_id}/checkpoints/${checkpoint!.id}`
        : `/api/v3/rewards/${owner_id}/${effective_reward_id}/checkpoints`

      const res  = await csrf_fetch(endpoint, {
        method : mode === 'edit' ? 'PUT' : 'POST',
        headers: { 'content-type': 'application/json' },
        body   : JSON.stringify({
          name          : name.trim(),
          url           : url.trim(),
          provider,
          anti_bypass  : effective_anti_bypass,
          provider_token: provider_token.trim() || null,
          provider_flags,
        }),
      })
      const json = await res.json()
      if (!json.success) { toast.danger(json.error ?? (mode === 'edit' ? 'Save failed' : 'Add failed')); return }
      toast.success(mode === 'edit' ? 'Checkpoint updated' : 'Checkpoint added')
      state.close()
      await on_saved()
    } catch {
      toast.danger('Network error')
    } finally {
      set_saving(false)
    }

  }

  const panel   = provider ? __provider_panel[provider] ?? null : null
  const options = mode === 'create' ? __create_provider_options : __provider_options
  // - edit guards the body on a present checkpoint so we never render a half-populated form;   - \\
  // - create is always ready once open.                                                         - \\
  const ready   = mode === 'create' ? true : !!checkpoint

  return (
    <HuiModal state={state}>
      <HuiModal.Backdrop isDismissable>
        <HuiModal.Container placement="center">
          <HuiModal.Dialog className="!p-0 overflow-hidden liquid-glass-border sm:!max-w-[520px] max-h-[calc(100dvh-2rem)] flex flex-col">
            {ready && (
              <div className="flex flex-col relative flex-1 min-h-0">

                {/* close button */}
                <Button
                  isIconOnly
                  variant   ="ghost"
                  size      ="sm"
                  aria-label="Close"
                  onPress   ={state.close}
                  className ="absolute top-3 right-3 z-20 bg-default/40 backdrop-blur-md hover:bg-default/65 liquid-glass-border"
                >
                  <Xmark />
                </Button>

                {/* header */}
                <div className="px-5 pt-5 pb-3 border-b border-separator">
                  <p className="text-[17px] font-normal text-foreground/95 truncate leading-tight pr-10" style={{ letterSpacing: '-0.2px' }}>
                    {mode === 'create' ? 'Add Checkpoint' : 'Edit Checkpoint'}
                  </p>
                </div>

                {/* body */}
                <div className="px-5 py-4 overflow-y-auto" style={{ maxHeight: 'min(560px, calc(100dvh - 240px))' }}>
                  <div className="space-y-4">

                    {/* name */}
                    <div className="flex flex-col gap-1.5">
                      <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
                        <PenNewSquare size={11} color="currentColor" weight="Bold" />
                        Checkpoint name
                      </label>
                      <Input
                        aria-label ="Checkpoint name"
                        placeholder="e.g. Step 1 — Linkvertise"
                        value      ={name}
                        onChange   ={e => set_name(e.target.value)}
                        className  ="bg-foreground/[0.06]"
                      />
                    </div>

                    {/* short url */}
                    <div className="flex flex-col gap-1.5">
                      <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
                        <LinkRound size={11} color="currentColor" weight="Bold" />
                        Short URL
                        {url_required && <span className="text-rose-400">*</span>}
                      </label>
                      <Input
                        aria-label ="Short URL"
                        placeholder="https://linkvertise.com/..."
                        value      ={url}
                        onChange   ={e => set_url(e.target.value)}
                        className  ="bg-foreground/[0.06]"
                      />
                      <p className="px-1 text-[11px] text-foreground/35">
                        {provider === 'Demo'
                          ? 'Optional for Demo — it auto-completes without an ad.'
                          : "The link you copied from your provider's dashboard."}
                      </p>
                    </div>

                    {/* provider — action row with single-select dropdown */}
                    <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden">
                      <div className="px-4 py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <ShieldCheck size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-[13px] text-foreground/85">Provider</p>
                            <p className="text-[11px] text-foreground/40 truncate">{provider ?? 'Pick one'}</p>
                          </div>
                        </div>
                        <Dropdown>
                          <Button variant="secondary" size="sm" className="w-44 justify-between shrink-0 bg-foreground/[0.06] hover:bg-foreground/[0.09]">
                            <span className="truncate text-foreground/70">{provider ?? 'Select...'}</span>
                            <AltArrowDown size={13} className="opacity-40 shrink-0" />
                          </Button>
                          <Dropdown.Popover placement="bottom end">
                            <Dropdown.Menu
                              selectionMode    ="single"
                              selectedKeys     ={provider ? new Set([provider]) : new Set()}
                              onSelectionChange={keys => set_provider((Array.from(keys as Set<string>)[0] as reward_provider | undefined) ?? null)}
                            >
                              {options.map(p => (
                                <Dropdown.Item key={p.id} id={p.id} textValue={p.name}><Label>{p.name}</Label></Dropdown.Item>
                              ))}
                            </Dropdown.Menu>
                          </Dropdown.Popover>
                        </Dropdown>
                      </div>
                    </div>

                    {/* retired provider — an old row whose integration no longer exists. no panel  */}
                    {/* renders for it, so say why and what to do instead.                          */}
                    {provider && __retired_provider_ids.includes(provider) && (
                      <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden">
                        <div className="px-4 py-3 flex items-start gap-2">
                          <DangerCircle size={13} color="currentColor" weight="Bold" className="text-danger mt-0.5 shrink-0" />
                          <p className="text-[12px] text-foreground/55 leading-relaxed">
                            {provider} is no longer supported and never verified completions. Visitors cannot finish this checkpoint. Pick another provider above and save.
                          </p>
                        </div>
                      </div>
                    )}

                    {/* per-provider panel */}
                    {panel && (
                      <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden">

                        {/* section title + optional badge */}
                        <div className="px-4 py-3 border-b border-separator/60 flex items-center gap-2">
                          <ShieldCheck size={14} color="currentColor" weight="Bold" className="text-foreground/55 shrink-0" />
                          <p className="text-[13px] text-foreground/85 flex-1">{panel.section_title}</p>
                          {panel.badge && panel.badge.text && (
                            <span className={`
                              text-[10.5px] font-medium px-2 py-0.5 rounded-md uppercase tracking-wide
                              ${panel.badge.tone === 'warn'
                                ? 'bg-warning/10 text-warning'
                                : 'bg-default/40 text-foreground/55'}
                            `}>
                              {panel.badge.text}
                            </span>
                          )}
                        </div>

                        {/* mode-specific body. callback-hash gets the toggle + token grid here.   */}
                        {/* Lootlabs (postback) renders its own 2-col Basic-toggle+token row below   */}
                        {/* — skip this generic grid so the token field doesn't render twice.        */}
                        {(panel.mode === 'callback-hash' || (panel.mode === 'postback' && provider !== 'Lootlabs')) && (
                          <div className="px-4 py-3 grid grid-cols-1 sm:grid-cols-2 gap-4">

                            {panel.mode === 'callback-hash' && (
                            <div className="flex flex-col gap-1.5">
                              <div className="flex items-center gap-2">
                                <Switch
                                  isSelected={anti_bypass}
                                  onChange   ={set_anti_bypass}
                                  className  ="shrink-0 overflow-visible"
                                >
                                  <Switch.Control className="!overflow-visible"><Switch.Thumb /></Switch.Control>
                                </Switch>
                                <span className="text-[13px] text-foreground/85">{panel.toggle_label ?? 'Anti-Bypass'}</span>
                              </div>
                              {panel.toggle_desc && (
                                <p className="text-[11px] text-foreground/40 leading-relaxed">{panel.toggle_desc}</p>
                              )}
                            </div>
                            )}

                            {panel.token_label && (
                              <div className="flex flex-col gap-1.5">
                                <label className="text-[11px] text-foreground/50">{panel.token_label}</label>
                                <Input
                                  aria-label ={panel.token_label}
                                  placeholder="paste token..."
                                  value      ={provider_token}
                                  onChange   ={e => set_provider_token(e.target.value)}
                                  disabled   ={panel.mode === 'callback-hash' && !anti_bypass}
                                  className  ="bg-foreground/[0.06] font-mono text-[12px]"
                                />
                                {panel.token_help && (
                                  <p className="text-[11px] text-foreground/40 leading-relaxed">{panel.token_help}</p>
                                )}
                              </div>
                            )}

                          </div>
                        )}

                        {panel.mode === 'no-verify' && (
                          <div className="px-4 py-3 flex items-start gap-2">
                            <DangerCircle size={13} color="currentColor" weight="Bold" className="text-warning mt-0.5 shrink-0" />
                            <p className="text-[12px] text-foreground/55 leading-relaxed">
                              This provider does not tell us when a visitor completes, so we trust the redirect. Bypass tools that hit the callback URL directly will pass through. Use only for low-value rewards or alongside other checkpoints.
                            </p>
                          </div>
                        )}

                        {panel.mode === 'experimental' && panel.token_label && (
                          <div className="px-4 py-3 flex flex-col gap-1.5">
                            {panel.toggle_desc && (
                              <p className="text-[11px] text-foreground/40 leading-relaxed">{panel.toggle_desc}</p>
                            )}
                            <label className="text-[11px] text-foreground/50 mt-1">{panel.token_label}</label>
                            <Input
                              aria-label ={panel.token_label}
                              placeholder="paste token..."
                              value      ={provider_token}
                              onChange   ={e => set_provider_token(e.target.value)}
                              className  ="bg-foreground/[0.06] font-mono text-[12px]"
                            />
                            {panel.token_help && (
                              <p className="text-[11px] text-foreground/40 leading-relaxed">{panel.token_help}</p>
                            )}
                          </div>
                        )}

                        {/* callback panel — edit shows the live opaque URL; create explains it's   */}
                        {/* generated on save (no finish_token exists yet).                          */}
                        {panel.callback_panel === 'callback-url' && reward_start_token && mode === 'edit' && callback_url && (
                          <div className="px-4 py-3 border-t border-separator/60">
                            <div className="flex items-center gap-2 text-[12px] text-foreground/80">
                              <LinkRound size={13} color="currentColor" weight="Bold" className="text-foreground/55 shrink-0" />
                              <code className="font-mono truncate flex-1 text-foreground/80">{callback_url}</code>
                              <button
                                onClick   ={() => on_copy('callback', callback_url)}
                                className ="shrink-0 rounded-md px-2 py-1 text-[10.5px] uppercase tracking-wide bg-foreground/[0.06] hover:bg-foreground/[0.10] text-foreground/70 hover:text-foreground/90 transition flex items-center gap-1"
                                aria-label="Copy callback URL"
                              >
                                <Copy size={11} color="currentColor" weight="Bold" />
                                {copied === 'callback' ? 'Copied' : 'Copy'}
                              </button>
                            </div>
                            <p className="text-[11px] text-foreground/40 mt-2 leading-relaxed flex items-start gap-1.5">
                              <InfoCircle size={11} color="currentColor" weight="Bold" className="text-foreground/35 mt-0.5 shrink-0" />
                              {provider === 'Work.ink'
                                ? 'Paste this as the destination of your Work.ink link. Keep {TOKEN} exactly as shown — Work.ink replaces it with the verification token when a visitor finishes.'
                                : "Paste this URL into your provider's dashboard as the destination of the link. Visitors land here after they finish."}
                            </p>
                          </div>
                        )}

                        {panel.callback_panel === 'callback-url' && mode === 'create' && (
                          <div className="px-4 py-3 border-t border-separator/60 flex items-start gap-1.5">
                            <InfoCircle size={11} color="currentColor" weight="Bold" className="text-foreground/35 mt-0.5 shrink-0" />
                            <p className="text-[11px] text-foreground/40 leading-relaxed">
                              A unique callback URL is generated once you add this checkpoint. Open it from Edit afterward to paste into your provider&apos;s dashboard.
                            </p>
                          </div>
                        )}

                        {/* Lootlabs only — two independent anti-bypass toggles. matches Lootlabs's own  */}
                        {/* dashboard which exposes both:                                                 */}
                        {/*   Basic (Redirect API)    → on save we call URL Encryptor with our /ads/      */}
                        {/*                              callback as destination_url, then append the     */}
                        {/*                              returned `&data=` to the link. Lootlabs honours  */}
                        {/*                              the encrypted destination instead of the         */}
                        {/*                              dashboard's preset destination.                  */}
                        {/*   Advanced (Postback API) → S2S callback fires per completion; we verify by   */}
                        {/*                              polling reward_postbacks for the matching row.   */}
                        {provider === 'Lootlabs' && (
                          <>
                            <div className="px-4 py-3 border-t border-separator/60 grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                              <div className="flex flex-col gap-1.5">
                                <div className="flex items-center gap-2">
                                  <Switch
                                    isSelected={anti_bypass}
                                    onChange   ={set_anti_bypass}
                                    className  ="shrink-0 overflow-visible"
                                  >
                                    <Switch.Control className="!overflow-visible"><Switch.Thumb /></Switch.Control>
                                  </Switch>
                                  <span className="text-[13px] text-foreground/85">Anti Bypass <span className="text-foreground/40 font-normal">(Basic)</span></span>
                                </div>
                                <p className="text-[11px] text-foreground/40 leading-relaxed">
                                  Visitors auto-redirect back to your reward after completing ads. Requires the API token on the right.
                                </p>
                              </div>
                              {panel.token_label && (
                                <div className="flex flex-col gap-1.5">
                                  <label className="text-[11px] text-foreground/50">{panel.token_label}</label>
                                  <Input
                                    aria-label ={panel.token_label}
                                    placeholder="paste token..."
                                    value      ={provider_token}
                                    onChange   ={e => set_provider_token(e.target.value)}
                                    className  ="bg-foreground/[0.06] font-mono text-[12px]"
                                  />
                                  {panel.token_help && (
                                    <p className="text-[11px] text-foreground/40 leading-relaxed">{panel.token_help}</p>
                                  )}
                                </div>
                              )}
                            </div>
                            <div className="px-4 py-3 border-t border-separator/60 flex flex-col gap-1.5">
                              <div className="flex items-center gap-2">
                                <Switch
                                  isSelected={lootlabs_advanced}
                                  onChange   ={set_lootlabs_advanced}
                                  className  ="shrink-0 overflow-visible"
                                >
                                  <Switch.Control className="!overflow-visible"><Switch.Thumb /></Switch.Control>
                                </Switch>
                                <span className="text-[13px] text-foreground/85">Advanced Anti Bypass <span className="text-foreground/40 font-normal">(Strong)</span></span>
                              </div>
                              <p className="text-[11px] text-foreground/40 leading-relaxed">
                                Lootlabs sends us a private notification for every completion, which we verify before issuing a key. Stack with Basic Anti Bypass above for stronger protection.
                              </p>
                            </div>
                          </>
                        )}

                        {/* postback URL panel — only shown when the advanced toggle is on. */}
                        {panel.callback_panel === 'postback-url' && postback_url && lootlabs_advanced && (
                          <div className="px-4 py-3 border-t border-separator/60">
                            <p className="text-[12px] font-medium text-foreground/85 mb-2">
                              Advanced Anti Bypass (Postback API)
                            </p>
                            <div className="flex items-center gap-2 text-[12px] text-foreground/80">
                              <LinkRound size={13} color="currentColor" weight="Bold" className="text-foreground/55 shrink-0" />
                              <code className="font-mono truncate flex-1 text-foreground/80">{postback_url}</code>
                              <button
                                onClick   ={() => on_copy('postback', postback_url)}
                                className ="shrink-0 rounded-md px-2 py-1 text-[10.5px] uppercase tracking-wide bg-foreground/[0.06] hover:bg-foreground/[0.10] text-foreground/70 hover:text-foreground/90 transition flex items-center gap-1"
                                aria-label="Copy postback URL"
                              >
                                <Copy size={11} color="currentColor" weight="Bold" />
                                {copied === 'postback' ? 'Copied' : 'Copy'}
                              </button>
                            </div>
                            <p className="text-[11px] text-foreground/40 mt-2 leading-relaxed">
                              Paste this URL into your Lootlabs dashboard{' '}
                              <a
                                href      ="https://creators.lootlabs.gg/"
                                target    ="_blank"
                                rel       ="noopener noreferrer"
                                className ="underline underline-offset-2 text-foreground/65 hover:text-foreground/85"
                              >
                                here
                              </a>. <span className="font-medium text-warning/90">Do not share it</span> — anyone with this URL can fake completions.
                            </p>
                            <div className="mt-3 flex items-center gap-2 text-[11px]">
                              <span
                                className={
                                  'inline-block w-1.5 h-1.5 rounded-full '
                                  + (last_postback_at ? 'bg-success' : 'bg-foreground/30')
                                }
                              />
                              <span className="text-foreground/55">
                                {last_postback_at
                                  ? <>Last postback received <span className="text-foreground/80">{__relative_time(last_postback_at)}</span></>
                                  : 'No postbacks received yet — paste the URL above into Lootlabs to start receiving them'}
                              </span>
                            </div>
                          </div>
                        )}

                      </div>
                    )}

                    {/* its own frame, deliberately outside the provider settings card: this reports on the */}
                    {/* saved checkpoint, it is not another setting to fill in. it leaves entirely while the */}
                    {/* form is dirty rather than showing a verdict about values no longer on screen.        */}
                    <AnimatePresence initial={false}>
                      {is_saved_state && (
                      <motion.div
                        key       ="selftest-card"
                        initial   ={reduce_motion ? false : { height: 0, opacity: 0 }}
                        animate   ={{ height: 'auto', opacity: 1, transition: reduce_motion ? { duration: 0 } : __test_reveal }}
                        exit      ={{ height: 0, opacity: 0, transition: reduce_motion ? { duration: 0 } : __test_collapse }}
                        className ="overflow-hidden"
                      >
                        <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden">
                          <div className="px-4 py-3 flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-3">
                            <p className="text-[12px] text-foreground/80 min-w-0">
                              Connection test
                              <span className="text-foreground/35"> · runs on the saved checkpoint</span>
                            </p>
                            <Button
                              variant   ="secondary"
                              size      ="sm"
                              isDisabled={testing}
                              onPress   ={on_selftest}
                              className ="shrink-0"
                            >
                              {/* crossfade the label so the button does not blink between states. */}
                              <AnimatePresence initial={false} mode="wait">
                                <motion.span
                                  key       ={testing ? 'busy' : 'idle'}
                                  initial   ={reduce_motion ? false : { opacity: 0, y: 3 }}
                                  animate   ={{ opacity: 1, y: 0, transition: reduce_motion ? { duration: 0 } : __test_pop }}
                                  exit      ={{ opacity: 0, y: -3, transition: reduce_motion ? { duration: 0 } : __test_collapse }}
                                  className ="inline-block"
                                >
                                  {testing ? 'Testing…' : 'Test connection'}
                                </motion.span>
                              </AnimatePresence>
                            </Button>
                          </div>

                          {/* passing checks collapse to one line. only rows that need the owner's       */}
                          {/* attention spell themselves out, so a healthy provider costs one line.      */}
                          {/* the card grows into the result instead of snapping, and the rows trail in  */}
                          {/* one after another. on_selftest clears test_result first, so a re-run exits */}
                          {/* the old answer before the new one arrives.                                 */}
                          <AnimatePresence initial={false}>
                            {test_result && (
                              <motion.div
                                key       ="selftest-result"
                                initial   ={reduce_motion ? false : { height: 0, opacity: 0 }}
                                animate   ={{ height: 'auto', opacity: 1, transition: reduce_motion ? { duration: 0 } : __test_reveal }}
                                exit      ={{ height: 0, opacity: 0, transition: reduce_motion ? { duration: 0 } : __test_collapse }}
                                className ="overflow-hidden"
                              >
                                <motion.div
                                  className="flex flex-col gap-1.5"
                                  variants ={rows_stagger}
                                  initial  ="hidden"
                                  animate  ="visible"
                                >
                                  {test_result.checks.some(c => c.status === 'pass') && (
                                    <motion.p variants={row_item} className="text-[11.5px] text-foreground/45">
                                      {test_result.checks.filter(c => c.status === 'pass').length} of {test_result.checks.length} checks passed
                                    </motion.p>
                                  )}
                                  {test_result.checks.filter(c => c.status !== 'pass').map(c => (
                                    <motion.p key={c.id} variants={row_item} className="text-[11.5px] leading-relaxed">
                                      <span className={c.status === 'warn' ? 'text-warning' : 'text-danger'}>{c.label}</span>
                                      <span className="text-foreground/45"> · {c.detail}</span>
                                    </motion.p>
                                  ))}
                                </motion.div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                          </div>
                        </div>
                      </motion.div>
                      )}
                    </AnimatePresence>

                  </div>
                </div>

                {/* footer */}
                <div className="px-5 py-3 border-t border-separator flex items-center justify-end gap-2 shrink-0">
                  <Button variant="secondary" size="sm" onPress={state.close} isDisabled={saving}>
                    Cancel
                  </Button>
                  <Button
                    variant   ="primary"
                    size      ="sm"
                    isDisabled={saving || !name.trim() || !provider || (url_required && !url.trim())}
                    onPress   ={handle_save}
                  >
                    {mode === 'create'
                      ? (saving ? 'Adding...'  : 'Add Checkpoint')
                      : (saving ? 'Saving...'  : 'Save Changes')}
                  </Button>
                </div>

              </div>
            )}
          </HuiModal.Dialog>
        </HuiModal.Container>
      </HuiModal.Backdrop>
    </HuiModal>
  )

}

// !!! PUBLIC WRAPPERS !!! \\

/**
 * @description per-checkpoint edit modal. populates from the `checkpoint` prop and PUTs to
 *   /api/v3/rewards/<owner>/<reward>/checkpoints/<cp>, then refetches the parent.
 * @param {edit_checkpoint_modal_props} props
 * @returns {JSX.Element}
 */
export function EditCheckpointModal(props: edit_checkpoint_modal_props) {

  return <CheckpointModal {...props} mode="edit" reward_id={null} />

}

/**
 * @description create-checkpoint modal. starts blank and POSTs a new checkpoint to
 *   /api/v3/rewards/<owner>/<reward>/checkpoints (reward_id prop), then refetches the parent.
 *   the Short URL is required for ad providers (Demo stays optional).
 * @param {create_checkpoint_modal_props} props
 * @returns {JSX.Element}
 */
export function CreateCheckpointModal(props: create_checkpoint_modal_props) {

  return <CheckpointModal {...props} mode="create" checkpoint={null} />

}
