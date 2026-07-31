import type { provider_adapter, selftest_result, verify_result } from '@core/integrations/rewards/types'
import { verdict }               from '@core/integrations/rewards/types'
import { hash_ip }               from '@core/crypto/hash'
import { session_secret }        from '@/lib/env'
import { probe_provider_host }   from '@core/integrations/rewards/providers/_trust_redirect'

// - Work.ink substitutes its verification token into the literal {TOKEN} placeholder the       - \\
// - owner puts in the link's destination URL (e.g. .../ads/callback/<x>/<y>?token={TOKEN}).    - \\
// - we exchange it server-side at /token/isValid, optionally with ?deleteToken=1 for strict    - \\
// - single-use semantics. unlike Linkvertise's 10s window, Work.ink's TTL is publisher-         - \\
// - configurable per-link, so the budget here is generous (5s). NOTE: Linkvertise auto-appends  - \\
// - its own ?hash=, but Work.ink ONLY sends a token when {TOKEN} is in the destination URL.     - \\

// - lenient token-shape guard: drop empty / oversized / junk before the network round-trip, but - \\
// - do NOT hard-fail on exact format — work.ink tokens are UUID-shaped today, and the           - \\
// - /token/isValid call below is the real authority either way. an over-strict regex here would - \\
// - false-reject a valid token if the format ever shifts.                                        - \\
const __token_shape_re = /^[A-Za-z0-9._-]{8,128}$/

const __endpoint_live = 'https://work.ink/_api/v2/token/isValid'

/**
 * @description the token-validity endpoint to call. REWARDS_WORKINK_ENDPOINT redirects it at a local
 *   mock so the deep self-test can drive every reply shape without a publisher account. IGNORED in
 *   production so a stray env var can never point verification at someone else's server.
 * @returns {string}
 */
function __endpoint(): string {

  if (process.env.NODE_ENV === 'production') return __endpoint_live
  return process.env.REWARDS_WORKINK_ENDPOINT ?? __endpoint_live

}

// - a work.ink token older than this was not minted by the hop we just dispatched. the provider's own - \\
// - expiry is publisher-configurable and can be generous, so we hold our own ceiling on top of it.    - \\
const __token_max_age_ms = 15 * 60 * 1000

interface workink_verify_body {
  valid   : boolean
  deleted?: boolean
  info   ?: {
    token       : string
    createdAt   : string
    byIp        : string
    linkId      : string
    expiresAfter: string
  }
}

export const workink: provider_adapter = {

  id: 'workink',

  build_redirect_url(cp /* , click_token, config */) {

    return cp.url

  },

  async verify_completion(click_token, returned_hash, config): Promise<verify_result> {

    // - empty token = the owner's Work.ink destination URL is missing ?token={TOKEN} (or used a - \\
    // - param we don't read). log loudly so the setup gap is visible in prod — console.error      - \\
    // - survives the removeConsole prod strip; console.log does not.                               - \\
    if (!returned_hash) {
      console.error(`[ - REWARDS - ] workink: MISSING token in callback (click_token=${click_token}) — add ?token={TOKEN} to the Work.ink link's destination URL`)
      // - owner setup gap, not a visitor bypass. - \\
      return verdict('unavailable', 'missing_token_param')
    }
    // - malformed token: reject before the network round-trip. /token/isValid is the real gate. - \\
    if (!__token_shape_re.test(returned_hash)) return verdict('rejected', 'malformed_token')

    const cfg = config as { single_use?: boolean }
    // - default to single-use: burn the token at the provider (deleteToken=1) so a captured token - \\
    // - can't be replayed across fresh clicks (each a distinct click_id) to mint extra keys. only  - \\
    // - an explicit single_use:false (owner opt-out) keeps the token reusable. the inline-token     - \\
    // - path leaves single_use undefined, so default-burn is what makes the common setup safe.       - \\
    const qs  = cfg.single_use === false ? '?deleteToken=0' : '?deleteToken=1'
    const url = `${__endpoint()}/${encodeURIComponent(returned_hash)}${qs}`

    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'manual' })
      if (res.status >= 300 && res.status < 400) {
        console.error(`[ - REWARDS - ] workink verify redirected (${res.status}) (click_token=${click_token}) — API contract drift`)
        return verdict('unavailable', `redirect_${res.status}`)
      }
      if (!res.ok) {
        console.error(`[ - REWARDS - ] workink verify http_${res.status} (click_token=${click_token})`)
        return verdict('unavailable', `http_${res.status}`)
      }
      const body = await res.json().catch(() => null) as workink_verify_body | null
      if (body === null) return verdict('unavailable', 'unparseable_body')
      if (body.valid !== true) return verdict('rejected', 'token_invalid')

      // - work.ink hands back the ip it minted the token for and when it minted it. both used to be   - \\
      // - read and thrown away, which left a captured token usable from another machine for as long as - \\
      // - the publisher's expiry allowed. bind them now.                                               - \\
      const cfg2 = config as { expected_ip_hash?: string | null }
      const info = body.info

      if (info?.byIp && cfg2.expected_ip_hash) {
        // - the provider reports a raw address; ours is salted, so hash theirs the same way before - \\
        // - comparing. a mismatch means the token was minted for a different network.              - \\
        const their_hash = await hash_ip(info.byIp, session_secret()).catch(() => null)
        if (their_hash && their_hash !== cfg2.expected_ip_hash) {
          console.error(`[ - REWARDS - ] workink: token minted for a different ip (click_token=${click_token})`)
          return verdict('rejected', 'ip_mismatch')
        }
      }

      if (info?.createdAt) {
        const age_ms = Date.now() - new Date(info.createdAt).getTime()
        if (Number.isFinite(age_ms) && age_ms > __token_max_age_ms) {
          console.error(`[ - REWARDS - ] workink: token too old (age_ms=${age_ms}, click_token=${click_token})`)
          return verdict('rejected', 'token_stale')
        }
      }

      return verdict('verified')
    } catch (e) {
      console.error(`[ - REWARDS - ] workink verify fetch failed (click_token=${click_token})`, (e as Error).message)
      return verdict('unavailable', 'fetch_failed')
    }

  },

  async selftest(cp): Promise<selftest_result> {

    const checks: selftest_result['checks'] = []

    checks.push(probe_provider_host(cp.provider, cp.url ?? ''))

    // - Work.ink only ever sends a token when the destination URL carries the {TOKEN} placeholder, so - \\
    // - a link without it silently disables verification. this is the single most common setup error. - \\
    checks.push(
      cp.url.includes('{TOKEN}') || cp.url.length === 0
        ? { id: 'placeholder', label: 'Destination placeholder', status: 'pass',  detail: 'Link is set up to pass {TOKEN} back to the callback URL.' }
        : { id: 'placeholder', label: 'Destination placeholder', status: 'warn',  detail: 'The saved link has no {TOKEN} placeholder. Add ?token={TOKEN} to the destination URL in Work.ink or completions cannot be verified.' },
    )

    try {
      const res  = await fetch(`${__endpoint()}/00000000-0000-4000-8000-000000000000?deleteToken=0`, { signal: AbortSignal.timeout(6000), redirect: 'manual' })
      const body = res.ok ? await res.json().catch(() => null) as workink_verify_body | null : null
      if (!res.ok || body === null) {
        checks.push({ id: 'endpoint', label: 'Verification endpoint', status: 'fail', detail: `Work.ink answered http_${res.status}. Verification cannot run right now.` })
      } else if (body.valid === true) {
        checks.push({ id: 'endpoint', label: 'Verification endpoint', status: 'warn', detail: 'A throwaway token was accepted as valid. Verification is not trustworthy.' })
      } else {
        checks.push({ id: 'endpoint', label: 'Verification endpoint', status: 'pass', detail: 'Endpoint reachable and the test token was correctly rejected.' })
      }
    } catch (e) {
      checks.push({ id: 'endpoint', label: 'Verification endpoint', status: 'fail', detail: `Could not reach Work.ink (${(e as Error).message}).` })
    }

    return { ok: checks.every(c => c.status === 'pass'), checks }

  },

}
