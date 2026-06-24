import type { NextRequest }    from 'next/server'
import type { reward_click_row,
              reward_row,
              reward_checkpoint_row,
              reward_signal_mode }  from '@/models/db'
import { hmac_verify, sha256 }     from '@core/crypto/hash'
import * as env                     from '@/lib/env'
import { normalize_browser,
         detect_device_type }       from '@core/integrations/rewards/ua_detect'
import { __bypass_referer_hosts,
         __provider_referer_allow } from '@/lib/constants'

// - userscript-bypass defense (server-side half). 8 probes evaluated at /ads/callback time. - \\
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

// - time-on-provider min. < 2s between /step redirect and /callback is impossible for a real - \\
// - ad watch. lower-bound only so legit users who close the tab quickly still pass other probes. - \\
const __time_on_provider_min_ms = 2 * 1000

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

/**
 * @description run all 9 server-side probes and return an aggregated verdict.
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

  const { req, reward, checkpoint, click, request_ip_hash, request_ip_prefix_hash, expected_sig, callback_sig, enforce, is_trust_redirect } = input
  const probes: probe_result[] = []

  // - shadow_mode: every probe runs + logs, but block is forced false in shadow. the CALLER owns - \\
  // - the posture: trust-only checkpoints (no provider-side completion proof) pass enforce=true so - \\
  // - the probes — their ONLY completion evidence — actually block, while verified providers keep   - \\
  // - the env-gated default ('shadow' until an owner flips 'enforce' after reviewing FP rate).       - \\
  // - when the caller doesn't specify, fall back to the global env default for back-compat.          - \\
  const shadow_mode = enforce !== undefined
    ? !enforce
    : process.env.REWARDS_USERSCRIPT_DEFENSE !== 'enforce'

  // ============================================================================
  // sv-hmac — callback URL signature check
  // ============================================================================
  // - depends on P2.12 (HMAC signing). when callers pass expected_sig + callback_sig we   - \\
  // - compare via timing-safe HMAC verify. when either is undefined (e.g. owners with old   - \\
  // - URLs without ?sig=) we treat as a soft signal at low weight rather than hard block —    - \\
  // - lets us roll out HMAC signing without breaking pre-signed checkpoints.                   - \\
  {
    let triggered = false
    let raw: Record<string, unknown> = {}
    if (expected_sig != null && callback_sig != null) {
      const secret = env.req_secret('REWARDS_HMAC_SECRET', 'dev-rewards-hmac-secret-change-me-0000000000000000')
      try {
        const ok = await hmac_verify(`${reward.start_token}:${checkpoint.finish_token}`, callback_sig, secret)
        triggered = !ok
        raw       = { reason: ok ? 'ok' : 'mismatch' }
      } catch {
        triggered = true
        raw       = { reason: 'verify_threw' }
      }
    } else {
      // - missing sig from older clients; surface but don't block - \\
      triggered = false
      raw       = { reason: 'no_sig_provided' }
    }
    probes.push({ probe_id: 'sv-hmac', mode: 'hard', triggered, score_contrib: 0, raw })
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
  // -   Tier-1 (zero-FP, always hard): direct-hit ('none') OR a known bypass-host Referer.            - \\
  // -   Tier-2 (shadow unless REWARDS_PROVIDER_REFERER_ENFORCE=1): trust-redirect callback whose       - \\
  // -   Referer is present but isn't the provider's own domain. an ABSENT Referer is never flagged.    - \\
  {
    const sfs       = (req.headers.get('sec-fetch-site') ?? '').toLowerCase()
    const ref_host  = __referer_host(req.headers.get('referer') ?? '')
    const is_bypass = ref_host !== '' && __host_matches(ref_host, __bypass_referer_hosts)

    // - Tier-1 (zero-FP, hard): a real trust-redirect completion ALWAYS arrives as a CROSS-SITE         - \\
    // - provider redirect — the navigation chain crosses out to the provider (Lockr/Linkvertise/…) and  - \\
    // - back, so the browser stamps Sec-Fetch-Site: cross-site. every other value is a bypass:           - \\
    // -   'none'        → visitor typed/pasted/bookmarked the callback URL (izen.lol: unlock → copy →    - \\
    // -                   paste the resolved /ads/callback link).                                        - \\
    // -   'same-origin' / 'same-site' → an in-page userscript navigated straight to /ads/callback from   - \\
    // -                   our own page, never visiting the provider.                                     - \\
    // -   '' (absent)   → stripped header / non-browser client.                                          - \\
    // - so fail CLOSED on anything that isn't 'cross-site'. Sec-Fetch-* are forbidden headers (page JS   - \\
    // - can't forge them), so a bypass can't fake 'cross-site'. only the dev-only Demo provider (no real - \\
    // - ad hop) legitimately lands non-cross-site → exempt it. real external providers are ALWAYS        - \\
    // - cross-site, so this never false-blocks a genuine completion. bypass-host Referer caught too.     - \\
    const direct_hit = sfs === 'none'
                       || (is_trust_redirect === true && sfs !== 'cross-site' && checkpoint.provider !== 'Demo')
    const tier1 = direct_hit || is_bypass

    // - Tier-2: shadow by default. only meaningful for trust-redirect checkpoints (verified providers  - \\
    // - have the provider hash as the gate). a present Referer that's neither a bypass host nor the     - \\
    // - provider's own domain is suspicious — but providers vary, so don't enforce until the owner      - \\
    // - confirms the real domains from SIGNAL_LOG_VERBOSE logs and flips the env flag. providers with   - \\
    // - no allowlist entry are never flagged here.                                                      - \\
    // - NOTE: Tier-2 needs its OWN gate, it can't ride the shared shadow_mode — trust-redirect already  - \\
    // - runs shadow_mode=false (enforce=true), so folding Tier-2 into `triggered` unconditionally would - \\
    // - hard-block Lockr on the UNVALIDATED allowlist immediately. the env flag keeps Tier-1 enforced   - \\
    // - while Tier-2 stays log-only (ref_unknown still rides `raw` for SIGNAL_LOG_VERBOSE review).      - \\
    const __t2_on     = process.env.REWARDS_PROVIDER_REFERER_ENFORCE === '1'
    // - Array.isArray guard, not `?? null`: checkpoint.provider is a dynamic key, so a non-own/proto - \\
    // - key ('__proto__') would resolve to a non-array and throw on .some(). isArray collapses both   - \\
    // - "no entry" and "weird key" to null safely.                                                    - \\
    const __allow_raw = __provider_referer_allow[checkpoint.provider]
    const __allow     = Array.isArray(__allow_raw) ? __allow_raw : null
    const ref_unknown = is_trust_redirect === true
                        && ref_host !== ''
                        && !is_bypass
                        && __allow !== null
                        && !__host_matches(ref_host, __allow)
    const tier2 = __t2_on && ref_unknown

    probes.push({
      probe_id     : 'sv-provider-origin',
      mode         : 'hard',
      triggered    : tier1 || tier2,
      score_contrib: 0,
      raw          : { sfs: sfs || null, ref_host: ref_host || null, is_bypass, ref_unknown, tier: tier1 ? 1 : (tier2 ? 2 : 0) },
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
    const ua_now           = req.headers.get('user-agent') ?? ''
    const fam_now          = normalize_browser(ua_now) ?? 'unknown'
    const dev_now          = detect_device_type(ua_now)
    const ua_hash_now      = 'v2:' + (await sha256(`${fam_now}|${dev_now}`)).slice(0, 16)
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
