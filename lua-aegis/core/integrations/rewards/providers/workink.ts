import type { provider_adapter } from '@core/integrations/rewards/types'

// - Work.ink returns a UUID v4 token in the callback URL (substituted from the literal   - \\
// - {TOKEN} placeholder in the destination URL the owner configured on Work.ink). we      - \\
// - exchange it server-side at /token/isValid, optionally with ?deleteToken=1 for         - \\
// - strict single-use semantics. unlike Linkvertise's 10s window, Work.ink's TTL is        - \\
// - publisher-configurable per-link, so the budget here is generous (5s).                  - \\

const __uuid_v4_re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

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

    // - cheap pre-check: a non-UUID-v4 string can never be a valid Work.ink token, save - \\
    // - the network round-trip and reject early.                                          - \\
    if (!returned_hash || !__uuid_v4_re.test(returned_hash)) return false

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
