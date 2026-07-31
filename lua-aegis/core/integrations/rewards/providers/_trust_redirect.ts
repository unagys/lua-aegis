import type { provider_adapter, selftest_check, selftest_result } from '@core/integrations/rewards/types'
import { verdict }               from '@core/integrations/rewards/types'
import { check_provider_link_host } from '@core/integrations/rewards/link_host'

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
 * @description shared selftest leg for every trust-redirect provider: confirm a locker link is saved
 *   and that the host actually answers. these providers have no verification API, so the only thing
 *   worth testing is that visitors will not be sent to a dead link.
 * @param {string} provider  provider id the checkpoint is filed under
 * @param {string} link      the locker URL that build_redirect_url will hand the visitor
 * @returns {Promise<selftest_check>}
 */
export async function probe_locker_link(provider: string, link: string): Promise<selftest_check> {

  if (!link || !/^https?:\/\//i.test(link)) {
    return { id: 'link', label: 'Locker link', status: 'fail', detail: 'No locker link saved. Paste the link whose destination is the callback URL below.' }
  }

  const host = check_provider_link_host(provider, link)
  if (!host.ok) {
    return {
      id    : 'link',
      label : 'Locker link',
      status: 'fail',
      detail: 'The locker link was not contacted because its domain does not match the selected provider.',
    }
  }

  try {
    const res = await fetch(link, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(6000) })
    // - 2xx and 3xx both mean the locker exists. only 4xx/5xx prove a dead or deleted link. - \\
    if (res.status >= 400) {
      return { id: 'link', label: 'Locker link', status: 'fail', detail: `The locker link answered http_${res.status}. Visitors would hit a dead page.` }
    }
    return { id: 'link', label: 'Locker link', status: 'pass', detail: 'Locker link is live.' }
  } catch (e) {
    return { id: 'link', label: 'Locker link', status: 'warn', detail: `Could not reach the locker link (${(e as Error).message}). It may still work for visitors.` }
  }

}

/**
 * @description selftest leg that re-checks the saved locker url against the provider's real domains.
 *   the save path rejects a mismatch, so this only ever fires on a row stored before that gate existed -
 *   which is exactly the row an owner needs to be told about.
 * @param {string} provider  provider id the checkpoint is filed under
 * @param {string} link      locker url the visitor would be sent to
 * @returns {selftest_check}
 */
export function probe_provider_host(provider: string, link: string): selftest_check {

  const v = check_provider_link_host(provider, link)
  if (v.ok) {
    return { id: 'host', label: 'Link domain', status: 'pass', detail: `Link is on a ${provider} domain.` }
  }
  if (v.reason === 'not_http') {
    return { id: 'host', label: 'Link domain', status: 'fail', detail: 'The saved link is not an http or https url.' }
  }
  if (v.reason === 'unparseable') {
    return { id: 'host', label: 'Link domain', status: 'fail', detail: 'The saved link is not a valid url.' }
  }
  return {
    id    : 'host',
    label : 'Link domain',
    status: 'fail',
    detail: `The saved link is not on a ${provider} domain, so this checkpoint does not send visitors to a real locker. Expected one of: ${v.expected.join(', ')}.`,
  }

}

// - every trust-redirect provider carries the same standing caveat, surfaced in the selftest so the - \\
// - owner understands what is and is not protecting them.                                            - \\
const __no_api_check: selftest_check = {
  id    : 'verification',
  label : 'Completion verification',
  status: 'warn',
  detail: 'This provider has no verification API. Completions are protected by the built-in bypass probes and the minimum-time floor only.',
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

      return verdict('verified')

    },

    async selftest(cp): Promise<selftest_result> {

      const flags  = (cp.provider_flags ?? {}) as { gpl_short_url?: unknown }
      const stored = flags.gpl_short_url
      const link   = typeof stored === 'string' && stored.length > 0 ? stored : cp.url
      const checks = [probe_provider_host(cp.provider, link), await probe_locker_link(cp.provider, link), __no_api_check]

      return { ok: checks.every(c => c.status === 'pass'), checks }

    },

  }

}
