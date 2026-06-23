import type { provider_adapter } from '@core/integrations/rewards/types'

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

  async verify_completion(click_token, returned_hash, config) {

    // - empty token = the owner's Work.ink destination URL is missing ?token={TOKEN} (or used a - \\
    // - param we don't read). log loudly so the setup gap is visible in prod — console.error      - \\
    // - survives the removeConsole prod strip; console.log does not.                               - \\
    if (!returned_hash) {
      console.error(`[ - REWARDS - ] workink: MISSING token in callback (click_token=${click_token}) — add ?token={TOKEN} to the Work.ink link's destination URL`)
      return false
    }
    // - malformed token: reject before the network round-trip. /token/isValid is the real gate. - \\
    if (!__token_shape_re.test(returned_hash)) return false

    const cfg = config as { single_use?: boolean }
    // - default to single-use: burn the token at the provider (deleteToken=1) so a captured token - \\
    // - can't be replayed across fresh clicks (each a distinct click_id) to mint extra keys. only  - \\
    // - an explicit single_use:false (owner opt-out) keeps the token reusable. the inline-token     - \\
    // - path leaves single_use undefined, so default-burn is what makes the common setup safe.       - \\
    const qs  = cfg.single_use === false ? '?deleteToken=0' : '?deleteToken=1'
    const url = `https://work.ink/_api/v2/token/isValid/${encodeURIComponent(returned_hash)}${qs}`

    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
      if (!res.ok) {
        console.log(`[ - REWARDS - ] workink verify http_${res.status} (click_token=${click_token})`)
        return false
      }
      const body = await res.json().catch(() => null) as workink_verify_body | null
      // - info.linkId / info.expiresAfter / info.byIp surface useful audit signal — the - \\
      // - controller persists `info` into reward_completions.raw_response via the adapter - \\
      // - return path when the controller layer captures it. for now we just gate on .valid. - \\
      return body?.valid === true
    } catch (e) {
      console.log(`[ - REWARDS - ] workink verify fetch failed (click_token=${click_token})`, (e as Error).message)
      return false
    }

  },

}
