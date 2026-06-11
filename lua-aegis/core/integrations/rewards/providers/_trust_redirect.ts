import type { provider_adapter } from '@core/integrations/rewards/types'

// - shared adapter + helper for GPL-style URL shorteners (ShrtFly, ShortJambo, Cuty.io,         - \\
// - ShrinkEarn). they all run the same "premium url shortener" codebase: it can CREATE short     - \\
// - links via an api token but exposes NO completion-verify endpoint and NO cryptographic         - \\
// - postback. so verification is trust-the-redirect (like Lockr) — the owner's short link points  - \\
// - its destination at our /ads/callback URL and the real anti-bypass runs UPSTREAM via the       - \\
// - always-on userscript_defense probes + the /finish velocity floor + IP binding inside          - \\
// - handle_callback_opaque. these providers count as TRUST-ONLY in the velocity floor so the       - \\
// - floor always applies (see v3.rewards_public.controller.ts).                                     - \\
// -                                                                                                  - \\
// - TWO setup modes:                                                                                 - \\
// -   · manual  — owner creates the locked link on the shortener, sets its destination to our       - \\
// -               /ads/callback URL, pastes the short link into cp.url. build_redirect_url uses it.  - \\
// -   · api     — owner pastes their shortener API token; we auto-create the locked link at save     - \\
// -               time (create_short_link below, called from the CRUD controller) and stash it in    - \\
// -               provider_flags.gpl_short_url. build_redirect_url prefers it over cp.url.           - \\

/**
 * @description create a locked short link on a GPL shortener whose destination is our callback URL.
 *   best-effort: returns null on any failure so the caller falls back to the owner's manual cp.url.
 *   the GPL "premium url shortener" API is GET {api_base}?api={token}&url={dest}, replying either
 *   JSON `{ status, shortenedUrl }` or a plain-text URL — we tolerate both.
 * @param {string} api_base    provider API base (e.g. https://cuty.io/api)
 * @param {string} api_token   owner's shortener API token
 * @param {string} destination the URL the short link should resolve to (our /ads/callback/...)
 * @returns {Promise<string | null>} the created short URL, or null on failure
 */
export async function create_short_link(
  api_base : string,
  api_token: string,
  destination: string,
): Promise<string | null> {

  try {
    const url = `${api_base}?api=${encodeURIComponent(api_token)}&url=${encodeURIComponent(destination)}`
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
    if (!res.ok) {
      console.log(`[ - REWARDS - ] gpl-shortener: create http_${res.status} (api_base=${api_base})`)
      return null
    }
    const text = (await res.text()).trim()

    // - GPL script default reply is JSON { status:'success', shortenedUrl }. some instances return - \\
    // - the bare URL as text. tolerate both; reject anything that isn't an http(s) URL.            - \\
    try {
      const j = JSON.parse(text) as { status?: string; shortenedUrl?: string }
      if (typeof j.shortenedUrl === 'string' && /^https?:\/\//i.test(j.shortenedUrl)) return j.shortenedUrl
    } catch {
      // - not JSON · fall through to the plain-text check - \\
    }
    if (/^https?:\/\//i.test(text)) return text

    console.log(`[ - REWARDS - ] gpl-shortener: unexpected create reply "${text.slice(0, 120)}" (api_base=${api_base})`)
    return null
  } catch (e) {
    console.log(`[ - REWARDS - ] gpl-shortener: create failed (api_base=${api_base})`, (e as Error).message)
    return null
  }

}

/**
 * @description build a trust-the-redirect adapter for a GPL-style shortener. build_redirect_url
 *   prefers the auto-created link (provider_flags.gpl_short_url) and falls back to the owner's
 *   manually-pasted cp.url. verify_completion is a no-op (true) — anti-bypass runs upstream.
 * @param {string} id - stable lowercase adapter id (e.g. 'shrtfly', 'cuty.io')
 * @returns {provider_adapter}
 */
export function make_gpl_shortener_adapter(id: string): provider_adapter {

  return {

    id,

    build_redirect_url(cp) {

      const flags  = (cp.provider_flags ?? {}) as { gpl_short_url?: unknown }
      const stored = flags.gpl_short_url
      return typeof stored === 'string' && stored.length > 0 ? stored : cp.url

    },

    async verify_completion() {

      return true

    },

  }

}
