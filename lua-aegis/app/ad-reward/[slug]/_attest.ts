// - pre-hop client attestation.                                                                      - \\
// -                                                                                                    - \\
// - the /init fingerprint is collected once, before the visitor has been anywhere. a bypass userscript  - \\
// - that only wakes up later sails past it. this module re-runs a deliberately CHEAP probe set right    - \\
// - before every hop out to a provider and posts the verdict, so the callback can require evidence      - \\
// - gathered on that specific hop.                                                                       - \\
// -                                                                                                       - \\
// - HONEST LIMITS: everything here is client-reported and therefore spoofable by a determined attacker.   - \\
// - its value is that the RECORD ITSELF is server-side, bound to the session cookie, the network prefix   - \\
// - and the browser class — so a replay from another machine has no attestation at all. the probes just   - \\
// - raise the cost for the mass-market tools that do not bother hiding.                                    - \\
// -                                                                                                          - \\
// - keep this fast: it runs on the critical path of the visitor's navigation. no network fingerprinting,     - \\
// - no timers, no awaits beyond the single POST — UX comes first.                                             - \\

export interface attest_payload {
  position  : number
  webdriver : boolean
  userscript: boolean
  tells     : string[]
}

/**
 * @description read the checkpoint position out of a step URL (/api/v3/r/<slug>/p/<idx>).
 * @param {string} step_url
 * @returns {number} position, or 0 when the URL has no trailing index
 */
export function position_from_step_url(step_url: string): number {

  const m = /\/p\/(\d+)(?:[/?#]|$)/.exec(step_url)
  return m ? Number(m[1]) : 0

}

/**
 * @description run the cheap synchronous probe set for the current page context.
 * @returns {Omit<attest_payload, 'position'>}
 */
export function collect_attest(): Omit<attest_payload, 'position'> {

  const tells: string[] = []

  const win = (k: string): boolean => {
    try { return typeof (window as unknown as Record<string, unknown>)[k] !== 'undefined' } catch { return false }
  }

  // - userscript managers expose GM_* only when the script runs in @sandbox page mode — which is    - \\
  // - exactly what the link-unlocker scripts use to reach into our page.                             - \\
  for (const k of ['GM_info', 'GM_xmlhttpRequest', 'GM_setValue', 'GM_getValue', 'GM', 'unsafeWindow']) {
    if (win(k)) tells.push(`gm:${k}`)
  }

  // - izen.lol-style unlockers stash the original locker URL in window.name across the hop. - \\
  try {
    if (typeof window.name === 'string' && /https?:\/\//i.test(window.name)) tells.push('window_name_url')
  } catch { /* cross-origin guard */ }

  let webdriver = false
  try { webdriver = navigator.webdriver === true } catch { /* older browsers */ }
  if (webdriver) tells.push('webdriver')

  return { webdriver, userscript: tells.some(t => t.startsWith('gm:') || t === 'window_name_url'), tells }

}

/**
 * @description collect and post the attestation for the checkpoint the visitor is about to enter.
 *   never throws and never blocks longer than the request. A failed post leaves no record; strict
 *   server posture blocks it, while the default posture avoids false positives from flaky webviews.
 * @param {string} slug_token  reward slug from the URL
 * @param {number} position    checkpoint position about to be entered
 * @returns {Promise<void>}
 */
export async function send_attest(slug_token: string, position: number): Promise<void> {

  if (!Number.isInteger(position) || position < 1) return

  try {
    await fetch(`/api/v3/r/${slug_token}/a`, {
      method     : 'POST',
      headers    : { 'content-type': 'application/json' },
      credentials: 'include',
      body       : JSON.stringify({ position, ...collect_attest() }),
      signal     : AbortSignal.timeout(3000),
    })
  } catch {
    // - Offline or aborted. The server applies the configured missing-record posture. - \\
  }

}
