import type { provider_adapter, selftest_result, verify_result } from '@core/integrations/rewards/types'
import { verdict }               from '@core/integrations/rewards/types'
import { probe_provider_host }   from '@core/integrations/rewards/providers/_trust_redirect'

// - Linkvertise wraps the publisher's destination URL. cp.url is the linkvertise        - \\
// - short link the owner pasted in the admin UI. on completion linkvertise redirects     - \\
// - back to the publisher with ?hash=<64-hex>, which we hand to verify_completion.        - \\
// - the anti-bypass API has a ~10 second hash-validity window, so /callback must         - \\
// - verify + 302 inside that budget; we wrap fetch in a 3s AbortController so a stuck    - \\
// - upstream connection can't blow the window.                                            - \\
// -                                                                                        - \\
// - MEASURED 2026-07-30: the anti_bypassing route answers 302 -> publisher homepage for a    - \\
// - rejected token (an unknown route under /api/v1 answers 403), and the homepage sits        - \\
// - behind Cloudflare. so redirects MUST NOT be followed: following one yields an HTML page   - \\
// - that used to fall through to the "unexpected body" branch and mask every token problem.   - \\

const __endpoint_live = 'https://publisher.linkvertise.com/api/v1/anti_bypassing'

/**
 * @description the anti-bypass endpoint to call. REWARDS_LINKVERTISE_ENDPOINT redirects it at a local
 *   mock so the deep self-test can exercise every reply shape without a publisher account. IGNORED in
 *   production so a stray env var can never point verification at someone else's server.
 * @returns {string}
 */
function __endpoint(): string {

  if (process.env.NODE_ENV === 'production') return __endpoint_live
  return process.env.REWARDS_LINKVERTISE_ENDPOINT ?? __endpoint_live

}

/**
 * @description call the anti-bypass endpoint once with redirects disabled. returns the trimmed body
 *   only for a genuine 2xx answer; every other transport outcome becomes a null with a reason so the
 *   caller can report 'unavailable' instead of guessing.
 * @param {string} token       publisher anti-bypass token
 * @param {string} hash        the hash to validate
 * @param {number} timeout_ms  abort budget
 * @returns {Promise<{ body: string | null; reason: string }>}
 */
async function __ask(token: string, hash: string, timeout_ms: number): Promise<{ body: string | null; reason: string }> {

  const ac    = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeout_ms)

  try {
    const url = `${__endpoint()}?token=${encodeURIComponent(token)}&hash=${encodeURIComponent(hash)}`
    const res = await fetch(url, { method: 'POST', signal: ac.signal, redirect: 'manual' })

    // - a redirect means the API refused to answer in-band (bad token / route gated). never follow it. - \\
    if (res.status >= 300 && res.status < 400) return { body: null, reason: `redirect_${res.status}` }
    if (!res.ok)                               return { body: null, reason: `http_${res.status}` }

    return { body: (await res.text()).trim(), reason: 'ok' }
  } catch (e) {
    return { body: null, reason: `fetch_failed:${(e as Error).message}` }
  } finally {
    clearTimeout(timer)
  }

}

export const linkvertise: provider_adapter = {

  id: 'linkvertise',

  build_redirect_url(cp /* , click_token, config */) {

    return cp.url

  },

  async verify_completion(click_token, returned_hash, config): Promise<verify_result> {

    const cfg = config as { anti_bypass_token?: string }

    // - explicit silent-fail logs so the operator can diagnose without grep-fu. console.error, not   - \\
    // - console.log: the prod build strips console.log (next.config removeConsole keeps only error), - \\
    // - so a console.log here is invisible exactly when it matters. same rule as the workink adapter. - \\
    if (!cfg.anti_bypass_token) {
      console.error(`[ - REWARDS - ] linkvertise: MISSING anti_bypass_token in checkpoint config (click_token=${click_token}) — paste your Publisher API token in the checkpoint's "Provider token" field`)
      return verdict('unavailable', 'missing_token')
    }
    if (!returned_hash) {
      console.error(`[ - REWARDS - ] linkvertise: MISSING hash in callback URL (click_token=${click_token}) — Linkvertise didn't redirect with ?hash=. enable Anti-Bypass on the link in Linkvertise publisher dashboard`)
      // - owner-side setup gap, not visitor misbehaviour: report unavailable so the visitor is never - \\
      // - accused of bypassing for a link the owner never armed.                                     - \\
      return verdict('unavailable', 'missing_hash')
    }

    // - 3s budget leaves headroom inside the 10s hash window for the downstream DB write. - \\
    const { body, reason } = await __ask(cfg.anti_bypass_token, returned_hash, 3000)

    if (body === null) {
      console.error(`[ - REWARDS - ] linkvertise: NO usable answer (${reason}) (click_token=${click_token}) — treating as provider unavailable, no key issued`)
      return verdict('unavailable', reason)
    }
    if (body === 'TRUE')  return verdict('verified')
    if (body === 'FALSE') {
      // - hash exists but Linkvertise says it's invalid. most common cause: hash was already      - \\
      // - consumed by an earlier callback hit (visitor refreshed). 10s TTL window already expired - \\
      // - is the runner-up. log so refresh-loop bugs in the visitor's browser are visible.        - \\
      console.error(`[ - REWARDS - ] linkvertise: hash REJECTED by API (click_token=${click_token}, hash=${returned_hash.slice(0, 12)}…) — likely already consumed or 10s window expired`)
      return verdict('rejected', 'hash_rejected')
    }
    // - body.toUpperCase().startsWith('INVALID TOKEN') covers the period / no-period variants. - \\
    // - this is a config issue (bad anti_bypass_token), not a real bypass.                      - \\
    if (body.toUpperCase().startsWith('INVALID TOKEN')) {
      console.error(`[ - REWARDS - ] linkvertise: INVALID anti_bypass_token (click_token=${click_token}) — token in dashboard doesn't match a Linkvertise publisher account`)
      return verdict('unavailable', 'invalid_token')
    }
    console.error(`[ - REWARDS - ] linkvertise: UNEXPECTED response body "${body.slice(0, 120)}" (click_token=${click_token})`)
    return verdict('unavailable', 'unexpected_body')

  },

  async selftest(cp, config): Promise<selftest_result> {

    const cfg   = config as { anti_bypass_token?: string }
    const token = (cfg.anti_bypass_token ?? '').trim()
    const host   = probe_provider_host(cp.provider, cp.url ?? '')

    if (!token) {
      return {
        ok    : false,
        checks: [host, { id: 'token', label: 'Anti-Bypass token', status: 'fail', detail: 'No token saved. Paste the Publisher Anti-Bypass token.' }],
      }
    }

    // - a throwaway hash can never be valid, so the ONLY informative part is which rejection we get:   - \\
    // - 'FALSE' proves the token authenticated and the contract still holds; 'INVALID TOKEN' proves    - \\
    // - the token is wrong; anything else means the API contract moved and verification is dead.       - \\
    const { body, reason } = await __ask(token, '00000000000000000000000000000000', 5000)

    if (body === null) {
      return {
        ok    : false,
        checks: [host, { id: 'endpoint', label: 'Anti-Bypass endpoint', status: 'fail', detail: `Linkvertise did not answer (${reason}). Verification cannot run — visitors will not receive keys.` }],
      }
    }
    if (body === 'FALSE') {
      return {
        ok    : host.status === 'pass',
        checks: [host, { id: 'endpoint', label: 'Anti-Bypass endpoint', status: 'pass', detail: 'Token accepted and the test hash was correctly rejected.' }],
      }
    }
    if (body.toUpperCase().startsWith('INVALID TOKEN')) {
      return {
        ok    : false,
        checks: [host, { id: 'token', label: 'Anti-Bypass token', status: 'fail', detail: 'Linkvertise does not recognise this token. Copy it again from your publisher settings.' }],
      }
    }
    if (body === 'TRUE') {
      return {
        ok    : false,
        checks: [host, { id: 'endpoint', label: 'Anti-Bypass endpoint', status: 'warn', detail: 'A throwaway hash was accepted as valid. Anti-Bypass is not actually protecting this link.' }],
      }
    }
    return {
      ok    : false,
      checks: [host, { id: 'endpoint', label: 'Anti-Bypass endpoint', status: 'fail', detail: `Unrecognised reply "${body.slice(0, 60)}". The Linkvertise API contract changed.` }],
    }

  },

}
