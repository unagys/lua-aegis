import type { NextRequest }    from 'next/server'
import type { reward_click_row,
              reward_row,
              reward_checkpoint_row,
              reward_signal_mode }  from '@/models/db'
import { sha256 }                   from '@core/crypto/hash'
import { normalize_browser,
         detect_device_type }       from '@core/integrations/rewards/ua_detect'
import { step_nonce_peek }          from '@core/security/reward_step_nonce'
import { attest_enabled,
         attest_strict,
         attest_peek }              from '@core/security/reward_attest'
import { __bypass_referer_hosts,
         __provider_referer_allow } from '@/lib/constants'

// - userscript-bypass defense (server-side half). 10 probes evaluated at /ads/callback time. - \\
// - matches /learned/planned/06-anti-bypass.md §"Server-side probes". the 10 CLIENT-side      - \\
// - probes need a bundled client SDK and are tracked separately as v1.2 work.                  - \\
// -                                                                                              - \\
// - decision algorithm: any HARD signal triggered → block. SOFT signals contribute to a score;   - \\
// - aggregate ≥ 0.85 → block. matches doc 06 §"Score aggregation".                                  - \\
// -                                                                                                - \\
// - SHADOW MODE: every probe runs and logs, but the decision returns 'pass' regardless. tunable    - \\
// - per-reward via rewards.provider_flags.userscript_defense ∈ { 'shadow', 'enforce' }; defaults    - \\
// - to 'shadow' for new rewards so owners can review FP rate before flipping to enforce.             - \\

export interface probe_result {
  probe_id     : string
  mode         : reward_signal_mode
  triggered    : boolean
  score_contrib: number
  raw         ?: Record<string, unknown>
}

export interface defense_verdict {
  block       : boolean
  reason      : string                  // - probe_id when blocked; 'pass' otherwise - \\
  score       : number                  // - aggregated soft score (0..1+) - \\
  shadow_mode : boolean                 // - true → block forced to false despite signals - \\
  probes      : probe_result[]          // - every probe's result; persisted to reward_signal_log - \\
}

// - SOFT thresholds tuned per doc 06. aggregate sum ≥ 0.85 → block. - \\
const __soft_block_threshold = 0.85

// - session-window bounds. lower bound 4s stays the anti-replay floor. upper bound raised to     - \\
// - 70min to align with the in_progress -> abandoned janitor (reward-janitor __STALE_CUTOFF_S =   - \\
// - 70*60); below that the janitor is the single source of truth for 'too slow'. the old 30min    - \\
// - cap false-positived slow / multi-checkpoint mobile users whose elapsed time is cumulative     - \\
// - from started_at across every checkpoint.                                                       - \\
const __session_min_ms = 4 * 1000
const __session_max_ms = 70 * 60 * 1000

// - time-on-provider min. no real locker completion round-trips in under 5s — the provider's own - \\
// - page load alone costs more than that. lower-bound only, so a legit user who closes the tab     - \\
// - quickly still passes every other probe. raised from 2s: the old floor was inside the noise of  - \\
// - an automated hop and never fired on anything a bypass tool actually did.                       - \\
const __time_on_provider_min_ms = 5 * 1000

// - sv-step-issued floor: the gap between our 302 out to the provider and the callback coming back.   - \\
// -                                                                                                    - \\
// - this is the ONLY per-checkpoint dwell measurement in the system. sv-time-min and sv-session-window  - \\
// - both measure from click.started_at, so on a multi-checkpoint chain every hop after the first        - \\
// - satisfies them for free; the /finish velocity floor is an aggregate over the whole chain. so a      - \\
// - fast-clicked hop is only ever caught here.                                                          - \\
// -                                                                                                      - \\
// - two tiers, because the two provider classes carry different evidence. a VERIFIED provider hands      - \\
// - back a proof a replayer cannot forge, so a short floor is enough to prove the dispatch happened. a    - \\
// - TRUST-REDIRECT provider (lockr and the shorteners) hands back nothing at all, so this dwell is the    - \\
// - closest thing to evidence that the locker was actually walked - it gets the longer floor.            - \\
// - tune via REWARDS_MIN_HOP_SECONDS and REWARDS_MIN_HOP_SECONDS_TRUST. the trust floor is 12s, not the   - \\
// - 20s first shipped: a two-page shortener with two 10s counters lands right on 20s, so the floor was     - \\
// - deciding honest completions on network jitter. the aggregate /finish velocity floor is the wide net;   - \\
// - this one only has to make an instant machine hop impossible.                                           - \\
const __hop_min_verified_ms = Math.max(0, parseInt(process.env.REWARDS_MIN_HOP_SECONDS       ?? '5',  10) || 5)  * 1000
const __hop_min_trust_ms    = Math.max(0, parseInt(process.env.REWARDS_MIN_HOP_SECONDS_TRUST ?? '12', 10) || 12) * 1000

/**
 * @description parse the host out of a Referer header, lowercased. returns '' when the header is
 *   absent or not a valid absolute URL — callers treat '' as "no provenance evidence" (never a
 *   block on its own, so a stripped Referer can't false-positive).
 * @param {string} referer  raw Referer header value
 * @returns {string} lowercase hostname, or '' when absent / unparseable
 */
function __referer_host(referer: string): string {

  if (!referer) return ''
  try {
    return new URL(referer).hostname.toLowerCase()
  } catch {
    return ''
  }

}

/**
 * @description test whether a host equals OR is a subdomain of any entry in a domain list. matches
 *   'izen.lol' and 'go.izen.lol' against ['izen.lol'] but never 'notizen.lol' (subdomain boundary
 *   enforced via the leading dot). list entries are assumed already-lowercase.
 * @param {string}            host  lowercase hostname (from __referer_host)
 * @param {readonly string[]} list  lowercase domains to match against
 * @returns {boolean}
 */
function __host_matches(host: string, list: readonly string[]): boolean {

  return list.some(d => host === d || host.endsWith(`.${d}`))

}

export interface origin_verdict {
  tier1      : boolean                  // - hard block on navigation provenance - \\
  tier2      : boolean                  // - referer host outside the provider allowlist (log-only by default) - \\
  is_bypass  : boolean                  // - Referer is a known link-unlocker host - \\
  sfs_absent : boolean                  // - client never sent Sec-Fetch-Site at all - \\
  in_page_nav: boolean                  // - same-origin / same-site jump straight to /ads/callback - \\
  ref_unknown: boolean                  // - present Referer that is not on the provider's allowlist - \\
  sfs        : string
  ref_host   : string
}

/**
 * @description decide the navigation provenance of an /ads/callback hit. pulled out of the probe so
 *   the rule can be asserted directly: this is the one gate that reads headers the visitor's client
 *   may simply not send, and getting it wrong blocks honest traffic on every single attempt.
 *
 *   Tier-1 reads only values a browser actively SET — 'none' (no initiator: typed, pasted or
 *   bookmarked), a same-origin/same-site jump on a trust-redirect checkpoint (an in-page userscript
 *   that never visited the provider), or a Referer from a known unlocker. an ABSENT Sec-Fetch-Site
 *   describes the client, not the visitor, so it is reported and not blocked unless the owner opts
 *   in with REWARDS_ORIGIN_REQUIRE_SFS=1.
 *
 *   Tier-2 is log-only until REWARDS_PROVIDER_REFERER_ENFORCE=1, because every allowlist entry is a
 *   guess about which host a provider issues its final hop from.
 * @param {object} input  raw header values plus the checkpoint's provider class
 * @returns {origin_verdict}
 */
export function evaluate_origin(input: {

  sfs               : string
  referer           : string
  provider          : string
  is_trust_redirect ?: boolean

}): origin_verdict {

  const sfs      = input.sfs.trim().toLowerCase()
  const ref_host = __referer_host(input.referer)
  const trust    = input.is_trust_redirect === true && input.provider !== 'Demo'

  const is_bypass   = ref_host !== '' && __host_matches(ref_host, __bypass_referer_hosts)
  const sfs_absent  = sfs === ''
  const in_page_nav = trust && (sfs === 'same-origin' || sfs === 'same-site')
  const strict_sfs  = trust && sfs_absent
  // - ShrtFly can open the completed destination as a user-activated new context, which browsers - \\
  // - report as Sec-Fetch-Site:none. the dispatch nonce + dwell/IP/UA checks remain the completion - \\
  // - evidence; a known unlocker Referer still blocks independently below.                           - \\
  const shrtfly_new_context = trust && input.provider === 'Shrtfly' && sfs === 'none'

  const __allow_raw = __provider_referer_allow[input.provider]
  const __allow     = Array.isArray(__allow_raw) ? __allow_raw : null
  const ref_unknown = trust
                      && ref_host !== ''
                      && !is_bypass
                      && __allow !== null
                      && !__host_matches(ref_host, __allow)

  return {
    tier1: (sfs === 'none' && !shrtfly_new_context) || in_page_nav || is_bypass || strict_sfs,
    tier2: ref_unknown && process.env.REWARDS_PROVIDER_REFERER_ENFORCE === '1',
    is_bypass,
    sfs_absent,
    in_page_nav,
    ref_unknown,
    sfs,
    ref_host,
  }

}

/**
 * @description run all 10 server-side probes and return an aggregated verdict.
 *   the controller persists every `probes[]` row to reward_signal_log regardless of shadow mode.
 * @param {object} input
 * @returns {Promise<defense_verdict>}
 */
export async function evaluate_signals(input: {

  req           : NextRequest
  reward        : reward_row
  checkpoint    : reward_checkpoint_row
  click         : reward_click_row
  request_ip_hash: string                  // - hashed at the callback handler via hash_ip() - \\
  request_ip_prefix_hash ?: string         // - /24-or-/64 prefix hash for sv-ip-binding (no FP on legacy rows) - \\
  expected_sig ?: string                   // - the HMAC the URL should carry; from the caller (P2.12) - \\
  callback_sig ?: string                   // - the HMAC the URL actually carried; from req.searchParams - \\
  enforce      ?: boolean                  // - per-checkpoint posture override; see shadow_mode below - \\
  is_trust_redirect ?: boolean             // - true when the provider has no completion proof (sv-provider-origin Tier-2) - \\

}): Promise<defense_verdict> {

  // - `reward` stays on the input interface for call-site compatibility but is no longer read: the - \\
  // - only consumer was the retired sv-hmac signature check.                                        - \\
  const { req, checkpoint, click, request_ip_prefix_hash, expected_sig, callback_sig, enforce, is_trust_redirect } = input
  const probes: probe_result[] = []

  // - shadow_mode: every probe runs + logs, but block is forced false in shadow. the CALLER owns - \\
  // - the posture: trust-only checkpoints (no provider-side completion proof) pass enforce=true so - \\
  // - the probes — their ONLY completion evidence — actually block, while verified providers keep   - \\
  // - the env-gated default ('shadow' until an owner flips 'enforce' after reviewing FP rate).       - \\
  // - when the caller doesn't specify, fall back to the global env default for back-compat.          - \\
  const shadow_mode = enforce !== undefined
    ? !enforce
    : process.env.REWARDS_USERSCRIPT_DEFENSE === 'shadow'

  // - UA family + device class hash for the current request. computed once: both sv-step-issued and - \\
  // - sv-header-consistency compare against it.                                                      - \\
  const __ua_now      = req.headers.get('user-agent') ?? ''
  const __ua_hash_now = 'v2:' + (await sha256(`${normalize_browser(__ua_now) ?? 'unknown'}|${detect_device_type(__ua_now)}`)).slice(0, 16)

  // ============================================================================
  // sv-hmac — RETIRED, informational only
  // ============================================================================
  // - never fired: the destination URL handed to providers is built without ?sig=, so callback_sig  - \\
  // - was always undefined and this probe always took the no_sig_provided branch. it is not worth   - \\
  // - fixing — the signature would be STATIC per checkpoint on a STATIC URL, so anyone holding the  - \\
  // - callback URL holds a valid signature too. sv-step-issued replaces it with state we own.        - \\
  // - the row stays so reward_signal_log's per-probe dashboard column keeps its history.             - \\
  {
    probes.push({
      probe_id     : 'sv-hmac',
      mode         : 'hard',
      triggered    : false,
      score_contrib: 0,
      raw          : { reason: 'retired', had_sig: callback_sig != null, had_expected: expected_sig != null },
    })
  }

  // ============================================================================
  // sv-step-issued — we must have dispatched this visitor to the provider ourselves
  // ============================================================================
  // - /p/[idx] writes a per-(click, checkpoint) record immediately before the 302 to the provider.   - \\
  // - a callback with no record means the visitor never passed through our step handler on THIS      - \\
  // - click — the exact shape of a capture-replay that fires recorded /ads/callback tuples. the      - \\
  // - record also pins the dispatch-time network prefix + UA class, so a proxied or re-hosted        - \\
  // - callback fails even when the tuple is fresh. consumed by the controller after the completion   - \\
  // - row lands, so an honest refresh takes the idempotent replay path and never reaches this probe. - \\
  {
    const rec = await step_nonce_peek(click.click_token, checkpoint.id)
    let triggered = false
    let raw: Record<string, unknown> = {}
    if (rec === 'unavailable') {
      // - store down. trust-only checkpoints have NO other completion evidence, so fail closed there. - \\
      // - verified providers still gate on the provider hash, so failing open keeps an infrastructure - \\
      // - blip from taking the whole funnel down.                                                      - \\
      triggered = is_trust_redirect === true
      raw       = { reason: 'store_unavailable', posture: triggered ? 'fail_closed' : 'fail_open' }
      if (!triggered) {
        console.error('[ - REWARDS - ] sv-step-issued store unavailable · failing OPEN on verified checkpoint')
      }
    } else if (rec === null) {
      triggered = true
      raw       = { reason: 'no_dispatch_record' }
    } else {
      const age_ms = Date.now() - rec.issued_at_ms
      // - the trust-redirect tier carries the longer dwell, because for those providers this measurement - \\
      // - is the completion evidence rather than a sanity check on top of it.                            - \\
      const min_age_ms = is_trust_redirect === true ? __hop_min_trust_ms : __hop_min_verified_ms
      // - empty stored value = record written by an older build; skip that leg instead of false-blocking. - \\
      const ip_ok  = rec.ip_prefix_hash === '' || request_ip_prefix_hash == null || rec.ip_prefix_hash === request_ip_prefix_hash
      const ua_ok  = rec.ua_hash        === '' || rec.ua_hash === __ua_hash_now
      const age_ok = age_ms >= min_age_ms
      triggered    = !age_ok || !ip_ok || !ua_ok
      raw          = { age_ms, age_ok, ip_ok, ua_ok, min_age_ms, tier: is_trust_redirect === true ? 'trust' : 'verified' }
    }
    probes.push({ probe_id: 'sv-step-issued', mode: 'hard', triggered, score_contrib: 0, raw })
  }

  // ============================================================================
  // sv-client-attest — fresh client evidence collected on THIS hop, not at /init
  // ============================================================================
  // - the /init fingerprint is a one-shot snapshot taken before the visitor ever leaves our page, so - \\
  // - a bypass tool that stays dormant until after it passes cleanly. the landing client re-probes    - \\
  // - immediately before each hop out and posts the verdict to /a; this probe blocks when that record - \\
  // - actively reports a webdriver / userscript, or when it is bound to a different network prefix or - \\
  // - browser class than the callback.                                                                 - \\
  // -                                                                                                   - \\
  // - verified providers may keep the configured fail-open posture because their provider proof is the - \\
  // - authorization boundary. trust-only checkpoints have no independent completion proof, so disabled, - \\
  // - unavailable, or missing attestation must fail closed.                                             - \\
  {
    let triggered = false
    let raw: Record<string, unknown> = {}

    if (!attest_enabled()) {
      triggered = is_trust_redirect === true
      raw       = { reason: 'disabled', posture: triggered ? 'fail_closed' : 'disabled' }
    } else {
      const rec = await attest_peek(click.click_token, checkpoint.position)
      if (rec === 'unavailable') {
        triggered = is_trust_redirect === true || attest_strict()
        raw       = { reason: 'store_unavailable', posture: triggered ? 'fail_closed' : 'fail_open' }
      } else if (rec === null) {
        triggered = is_trust_redirect === true || attest_strict()
        raw       = { reason: 'no_attestation', posture: triggered ? 'fail_closed' : 'fail_open' }
      } else {
        const ip_ok = rec.ip_prefix_hash === '' || request_ip_prefix_hash == null || rec.ip_prefix_hash === request_ip_prefix_hash
        const ua_ok = rec.ua_hash        === '' || rec.ua_hash === __ua_hash_now
        triggered   = rec.webdriver || rec.userscript || !ip_ok || !ua_ok
        raw         = {
          age_ms    : Date.now() - rec.at_ms,
          webdriver : rec.webdriver,
          userscript: rec.userscript,
          tells     : rec.tells,
          ip_ok,
          ua_ok,
        }
      }
    }
    probes.push({ probe_id: 'sv-client-attest', mode: 'hard', triggered, score_contrib: 0, raw })
  }

  // ============================================================================
  // sv-provider-origin — callback navigation provenance (anti link-unlocker, e.g. izen.lol)
  // ============================================================================
  // - a real provider completion reaches /ads/callback as a CROSS-SITE top-level redirect FROM the   - \\
  // - provider (Sec-Fetch-Site: cross-site, Referer = provider domain). link-unlockers resolve our    - \\
  // - STATIC /ads/callback URL and hand it to the visitor, who then PASTES it (Sec-Fetch-Site: none — - \\
  // - a redirect is NEVER 'none') or CLICKS it from the unlocker page (Referer = the unlocker host).  - \\
  // - Sec-Fetch-* are forbidden headers — page JS can't forge them, the browser sets them from the    - \\
  // - real navigation — so this is the one provenance signal a bypass can't fake.                     - \\
  // - the rule itself lives in evaluate_origin() so it can be asserted without a request; see there   - \\
  // - for why an ABSENT Sec-Fetch-Site is reported rather than blocked.                                - \\
  {
    const origin = evaluate_origin({
      sfs              : req.headers.get('sec-fetch-site') ?? '',
      referer          : req.headers.get('referer')        ?? '',
      provider         : checkpoint.provider,
      is_trust_redirect,
    })
    probes.push({
      probe_id     : 'sv-provider-origin',
      mode         : 'hard',
      triggered    : origin.tier1 || origin.tier2,
      score_contrib: 0,
      raw          : {
        sfs        : origin.sfs      || null,
        ref_host   : origin.ref_host || null,
        is_bypass  : origin.is_bypass,
        sfs_absent : origin.sfs_absent,
        in_page_nav: origin.in_page_nav,
        ref_unknown: origin.ref_unknown,
        tier       : origin.tier1 ? 1 : (origin.tier2 ? 2 : 0),
      },
    })
  }

  // ============================================================================
  // sv-ip-binding — client IP at /callback must match the hash captured at /start
  // ============================================================================
  {
    // - prefix-binding (/24 v4, /64 v6): compare the stored start-time prefix hash from the         - \\
    // - fingerprint jsonb, not the exact ip_hash, so mobile CGNAT churn doesn't false-positive.     - \\
    // - legacy rows with no stored prefix -> probe passes (no FP). exact ip stays elsewhere.        - \\
    const __stored_prefix = (click.fingerprint as { ipp?: string } | null)?.ipp ?? null
    const triggered       = __stored_prefix != null && request_ip_prefix_hash != null && __stored_prefix !== request_ip_prefix_hash
    probes.push({
      probe_id     : 'sv-ip-binding',
      mode         : 'hard',
      triggered,
      score_contrib: 0,
      raw          : { has_stored: __stored_prefix != null, matches: !triggered },
    })
  }

  // ============================================================================
  // sv-vis-binding — FingerprintJS visitor_id stability across the session
  // ============================================================================
  // - gated on env: if FingerprintJS isn't wired (P0.2's deferred half), skip. without it, - \\
  // - this probe is a no-op rather than a false-positive generator.                          - \\
  {
    const fp_enabled  = process.env.FINGERPRINT_SECRET_KEY != null
    const header_vid  = req.headers.get('x-aegis-visitor-id')      // - landing page sends this when FP is loaded - \\
    let   triggered   = false
    if (fp_enabled && click.visitor_id && header_vid) {
      triggered = click.visitor_id !== header_vid
    }
    probes.push({
      probe_id     : 'sv-vis-binding',
      mode         : 'hard',
      triggered,
      score_contrib: 0,
      raw          : { fp_enabled, has_header: header_vid != null, has_stored: click.visitor_id != null },
    })
  }

  // ============================================================================
  // sv-replay — once-only callback per (click, checkpoint)
  // ============================================================================
  // - the actual nonce-store enforcement is the UNIQUE(click_id, checkpoint_id) index on - \\
  // - reward_completions. by the time evaluate_signals runs, the controller hasn't yet     - \\
  // - tried to insert; we report this probe as informational here (mode=hard, triggered=false  - \\
  // - always at probe time) and the controller's INSERT failure is the real gate.              - \\
  // - probe row exists so the dashboard's per-probe trigger rate UI has a column for it.        - \\
  {
    probes.push({
      probe_id     : 'sv-replay',
      mode         : 'hard',
      triggered    : false,
      score_contrib: 0,
      raw          : { gate: 'reward_completions UNIQUE(click_id, checkpoint_id)' },
    })
  }

  // ============================================================================
  // sv-time-min — minimum time on provider page
  // ============================================================================
  {
    const elapsed_ms = Date.now() - new Date(click.started_at).getTime()
    const triggered  = elapsed_ms < __time_on_provider_min_ms
    probes.push({
      probe_id     : 'sv-time-min',
      mode         : 'hard',
      triggered,
      score_contrib: 0,
      raw          : { elapsed_ms, threshold_ms: __time_on_provider_min_ms },
    })
  }

  // ============================================================================
  // sv-header-consistency — UA + sec-ch-ua-platform hash unchanged between /start and /callback
  // ============================================================================
  // - migration 063 brought back ua_hash text(16) on reward_clicks. /start stamps                 - \\
  // -   sha256(`${ua}|${platform}`).slice(0,16). /callback recomputes the same with current       - \\
  // -   headers and compares — mismatch = bypass tool replayed callback with different UA OR      - \\
  // -   visitor opened the callback in a different browser. hard-block on mismatch.                - \\
  // - tolerance: missing ua_hash on the click row (legacy or unflagged path) = probe passes —      - \\
  // -   no false positive when feature was rolled out post-row.                                     - \\
  {
    const ua_hash_now      = __ua_hash_now
    const ua_hash_then     = click.ua_hash ?? ''
    // - only compare normalized ('v2:') hashes. rows stamped with the pre-normalization raw-UA hash   - \\
    // - (no prefix, legacy or in-flight at deploy) are skipped so the format change doesn't FP them.  - \\
    const triggered        = ua_hash_then.startsWith('v2:') && ua_hash_now !== ua_hash_then
    probes.push({
      probe_id     : 'sv-header-consistency',
      mode         : 'hard',
      triggered,
      score_contrib: 0,
      raw          : { matches: !triggered, has_stored: ua_hash_then !== '' },
    })
  }

  // ============================================================================
  // sv-session-window — flow time must be in [4s, 70min]
  // ============================================================================
  {
    const elapsed_ms = Date.now() - new Date(click.started_at).getTime()
    const triggered  = elapsed_ms < __session_min_ms || elapsed_ms > __session_max_ms
    probes.push({
      probe_id     : 'sv-session-window',
      mode         : 'hard',
      triggered,
      score_contrib: 0,
      raw          : { elapsed_ms, min_ms: __session_min_ms, max_ms: __session_max_ms },
    })
  }

  // ============================================================================
  // sv-completion-idempotency — informational mirror of the DB UNIQUE constraint
  // ============================================================================
  {
    probes.push({
      probe_id     : 'sv-completion-idempotency',
      mode         : 'hard',
      triggered    : false,
      score_contrib: 0,
      raw          : { gate: 'reward_completions UNIQUE; controller handles 23505' },
    })
  }

  // - aggregation - \\
  // - hard probe triggered → immediate block (high confidence) - \\
  for (const p of probes) {
    if (p.mode === 'hard' && p.triggered) {
      return {
        block      : !shadow_mode,
        reason     : `hard:${p.probe_id}`,
        score      : 1.0,
        shadow_mode,
        probes,
      }
    }
  }

  // - soft signals sum to a score; reserved for future probes (none today are soft).         - \\
  // - the doc 06 client-side half mostly contributes to this; once those ship, sv-asn-rep     - \\
  // - and a few others move from /start gate to here.                                          - \\
  const soft_sum = probes
    .filter(p => p.mode === 'soft' && p.triggered)
    .reduce((sum, p) => sum + p.score_contrib, 0)

  if (soft_sum >= __soft_block_threshold) {
    return {
      block      : !shadow_mode,
      reason     : 'soft_aggregate',
      score      : soft_sum,
      shadow_mode,
      probes,
    }
  }

  return { block: false, reason: 'pass', score: soft_sum, shadow_mode, probes }

}

/**
 * @description translate a blocking verdict into the ?err= code the landing page shows the visitor.
 *   not every hard probe means "you cheated": a stale session, a device switch, a network hand-off
 *   and one of our own stores being down all fail closed for good reasons, and each deserves copy
 *   that tells the visitor what to actually do. only the probes that describe deliberate tampering
 *   keep the accusatory 'bypass' panel. the block itself is unchanged — this is purely what we say.
 * @param {defense_verdict} verdict  the verdict returned by evaluate_signals
 * @returns {string} landing-page error code, e.g. 'bypass' | 'session_expired' | 'verify_browser'
 */
export function visitor_err_code(verdict: defense_verdict): string {

  const probe_id = verdict.reason.startsWith('hard:') ? verdict.reason.slice(5) : verdict.reason
  const probe    = verdict.probes.find(p => p.probe_id === probe_id)
  const raw      = (probe?.raw ?? {}) as Record<string, unknown>

  switch (probe_id) {
    case 'sv-session-window': {
      const elapsed = typeof raw.elapsed_ms === 'number' ? raw.elapsed_ms : 0
      const min_ms  = typeof raw.min_ms     === 'number' ? raw.min_ms     : 0
      return elapsed < min_ms ? 'too_fast' : 'session_expired'
    }
    case 'sv-time-min':
      return 'too_fast'
    case 'sv-step-issued':
      if (raw.reason === 'store_unavailable') return 'verify_unavailable'
      if (raw.age_ok  === false)              return 'too_fast'
      if (raw.ua_ok   === false)              return 'browser_changed'
      if (raw.ip_ok   === false)              return 'network_changed'
      return 'bypass'
    case 'sv-client-attest':
      // - a present record reporting a webdriver or a userscript is real evidence; everything else - \\
      // - this probe fires on is a missing / unbindable beacon, which is a retry, not a verdict.    - \\
      if (raw.webdriver === true || raw.userscript === true) return 'bypass'
      return 'verify_browser'
    case 'sv-header-consistency':
      return 'browser_changed'
    case 'sv-ip-binding':
      return 'network_changed'
    default:
      return 'bypass'
  }

}
