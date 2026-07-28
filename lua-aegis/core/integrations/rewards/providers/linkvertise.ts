import type { provider_adapter } from '@core/integrations/rewards/types'

// - Linkvertise wraps the publisher's destination URL. cp.url is the linkvertise        - \\
// - short link the owner pasted in the admin UI. on completion linkvertise redirects     - \\
// - back to the publisher with ?hash=<64-hex>, which we hand to verify_completion.        - \\
// - the anti-bypass API has a ~10 second hash-validity window, so /callback must         - \\
// - verify + 302 inside that budget; we wrap fetch in a 3s AbortController so a stuck    - \\
// - upstream connection can't blow the window.                                            - \\

export const linkvertise: provider_adapter = {

  id: 'linkvertise',

  build_redirect_url(cp /* , click_token, config */) {

    return cp.url

  },

  async verify_completion(click_token, returned_hash, config) {

    const cfg = config as { anti_bypass_token?: string }

    // - explicit silent-fail logs so the operator can diagnose without grep-fu. console.error, not   - \\
    // - console.log: the prod build strips console.log (next.config removeConsole keeps only error), - \\
    // - so a console.log here is invisible exactly when it matters. same rule as the workink adapter. - \\
    if (!cfg.anti_bypass_token) {
      console.error(`[ - REWARDS - ] linkvertise: MISSING anti_bypass_token in checkpoint config (click_token=${click_token}) — paste your Publisher API token in the checkpoint's "Provider token" field`)
      return false
    }
    if (!returned_hash) {
      console.error(`[ - REWARDS - ] linkvertise: MISSING hash in callback URL (click_token=${click_token}) — Linkvertise didn't redirect with ?hash=. enable Anti-Bypass on the link in Linkvertise publisher dashboard`)
      return false
    }

    // - 3s budget leaves headroom inside the 10s hash window for the downstream DB write. - \\
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), 3000)

    try {
      const url = `https://publisher.linkvertise.com/api/v1/anti_bypassing`
                + `?token=${encodeURIComponent(cfg.anti_bypass_token)}`
                + `&hash=${encodeURIComponent(returned_hash)}`
      const res  = await fetch(url, { method: 'POST', signal: ac.signal })
      const body = (await res.text()).trim()

      if (body === 'TRUE')  return true
      if (body === 'FALSE') {
        // - hash exists but Linkvertise says it's invalid. most common cause: hash was already      - \\
        // - consumed by an earlier callback hit (visitor refreshed). 10s TTL window already expired - \\
        // - is the runner-up. log so refresh-loop bugs in the visitor's browser are visible.        - \\
        console.error(`[ - REWARDS - ] linkvertise: hash REJECTED by API (click_token=${click_token}, hash=${returned_hash.slice(0, 12)}…) — likely already consumed or 10s window expired`)
        return false
      }
      // - body.toUpperCase().startsWith('INVALID TOKEN') covers the period / no-period variants. - \\
      // - this is a config issue (bad anti_bypass_token), not a real bypass — log loudly so ops  - \\
      // - sees it in the admin dashboard before users complain.                                  - \\
      if (body.toUpperCase().startsWith('INVALID TOKEN')) {
        console.error(`[ - REWARDS - ] linkvertise: INVALID anti_bypass_token (click_token=${click_token}) — token in dashboard doesn't match a Linkvertise publisher account`)
        return false
      }
      console.error(`[ - REWARDS - ] linkvertise: UNEXPECTED response body "${body}" (click_token=${click_token})`)
      return false
    } catch (e) {
      console.error(`[ - REWARDS - ] linkvertise: fetch FAILED (click_token=${click_token})`, (e as Error).message)
      return false
    } finally {
      clearTimeout(timer)
    }

  },

}
