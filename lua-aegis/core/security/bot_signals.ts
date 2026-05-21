// - http-layer bot-signal detector. zero-cost, $0 infra. runs at /start before any DB write.    - \\
// - chosen after the chrome 147+ incognito-detection arms race ended in a draw — bots ARE still   - \\
// - distinguishable from real browsers at the HTTP layer (curl/python/playwright don't fake the    - \\
// - sec-fetch / sec-ch-ua / accept-language triad correctly), and that's a defense we can ship.     - \\
// -                                                                                                  - \\
// - philosophy: HARD signals (curl/python/known-headless UA) → block on first hit. SOFT signals       - \\
// - (missing sec-fetch, sec-ch-ua absent on a UA that should have it) → score-aggregate, persisted    - \\
// - for forensics but NOT used for blocking yet. once the user reviews real traffic distribution we   - \\
// - can flip soft signals into block paths via threshold tuning, NOT code change.                      - \\
// -                                                                                                    - \\
// - chrome / firefox / safari coverage references:                                                      - \\
// -   - sec-fetch-* headers are required by Fetch spec since Chrome 76 / FF 90 / Safari 16.4              - \\
// -   - sec-ch-ua / sec-ch-ua-mobile / sec-ch-ua-platform are required since Chrome 90 / Edge 90          - \\
// -   - accept-language is sent by EVERY real browser since forever                                       - \\

export interface bot_signal_def {

  signal_id    : string
  triggered    : boolean
  score_contrib: number

}

export interface bot_verdict {

  score   : number                                  // - aggregated (0..1+) - \\
  signals : string[]                                // - ids of triggered signals (for forensics) - \\
  verdict : 'allow' | 'suspect' | 'block'
  ua_class: 'browser' | 'automation_lib' | 'headless' | 'unknown'

}

// - SCORE THRESHOLDS · keep wide gap between suspect/block so soft signals can't accidentally hard-block - \\
const __block_threshold   = 0.85
const __suspect_threshold = 0.50

// - automation libraries / scripted clients · these never have a legitimate reason to hit a reward       - \\
// - landing page. case-insensitive match against user-agent.                                              - \\
// - INTENTIONALLY EXCLUDED: Postman / insomnia · those are interactive dev tools the reward OWNER          - \\
// - uses to test their own visitor flow. blocking them generated false positives during initial rollout    - \\
// - (operator hitting /start from Postman → 403). real bypassers don't UA-tag themselves as Postman.        - \\
const __automation_ua_patterns: RegExp[] = [
  /\bcurl\//i,
  /\bwget\//i,
  /\bpython-requests\//i,
  /\bpython-urllib\b/i,
  /\bGo-http-client\//i,
  /\bnode-fetch\//i,
  /\baxios\//i,
  /\bokhttp\//i,
  /\bJava\//i,
  /\bhttpx\//i,
  /\baiohttp\//i,
  /\blibwww-perl\//i,
  /\bRuby\b/i,
  /\bPHP\//i,
  /\brust-reqwest\b/i,
  /\bApache-HttpClient\//i,
  /\bWinHTTP\b/i,
  /\bzgrab\//i,
  /\bMasscan\b/i,
]

// - known headless / automation drivers · catches Playwright (HeadlessChrome UA), Puppeteer, Selenium    - \\
// - WebDriver, PhantomJS. real Chrome users do NOT have "Headless" in their UA.                         - \\
const __headless_ua_patterns: RegExp[] = [
  /HeadlessChrome/i,
  /\bPhantomJS\b/i,
  /\bSelenium\b/i,
  /\bWebDriver\b/i,
  /\bPuppeteer\b/i,
  /\bPlaywright\b/i,
  /\bcypress\b/i,
  /\bChrome-Lighthouse\b/i,
  /\bAcceptLanguage\b/i,                                       // - some bots leak "AcceptLanguage" in UA - \\
]

/**
 * @description extract Chrome major version from a user-agent string. returns 0 when the UA is
 *   not Chromium-family. used to decide whether sec-ch-ua / sec-fetch-* absence is a signal —
 *   pre-Chrome-90 didn't send sec-ch-ua at all so missing it isn't suspicious there.
 * @param {string} ua
 * @returns {number} Chrome major version, or 0 when not Chromium
 */
function __chrome_major(ua: string): number {

  // - "Chrome/119.0.0.0" — match the Chrome token only (Edg/, OPR/ etc. coexist but Chrome is always present in Chromium UAs) - \\
  const m = ua.match(/Chrome\/(\d+)/)
  return m ? Number(m[1]) : 0

}

/**
 * @description detect bot signals from inbound request headers. pure function — no DB,
 *   no async, safe to call before any reward logic. returns aggregated score + verdict.
 *
 *   verdict 'block' fires ONLY on HARD signals (automation lib / known headless UA). soft
 *   signals (missing sec-fetch, sec-ch-ua absent on a Chrome 90+ UA) contribute to the score
 *   but stay below the block threshold by design — they're persisted to fingerprint.bot_sigs
 *   so the operator can review real traffic before tightening.
 *
 * @param {Headers} headers  inbound NextRequest.headers
 * @returns {bot_verdict}
 */
export function detect_bot_signals(headers: Headers): bot_verdict {

  const ua          = headers.get('user-agent')          ?? ''
  const accept_lang = headers.get('accept-language')     ?? ''
  const accept      = headers.get('accept')              ?? ''
  const sec_fetch_s = headers.get('sec-fetch-site')      ?? ''
  const sec_fetch_m = headers.get('sec-fetch-mode')      ?? ''
  const sec_fetch_d = headers.get('sec-fetch-dest')      ?? ''
  const sec_ch_ua   = headers.get('sec-ch-ua')           ?? ''
  const sec_ch_plat = headers.get('sec-ch-ua-platform')  ?? ''

  const signals: bot_signal_def[] = []

  // !!! HARD SIGNALS — automation libraries / scripted clients !!! \\

  // - any automation-lib pattern hit → block on its own (weight 1.0). - \\
  const ua_is_automation_lib = __automation_ua_patterns.some(p => p.test(ua))
  signals.push({
    signal_id    : 'ua_automation_lib',
    triggered    : ua_is_automation_lib,
    score_contrib: ua_is_automation_lib ? 1.0 : 0,
  })

  // - HeadlessChrome / Playwright / Selenium / PhantomJS / Puppeteer UA strings → block (weight 1.0). - \\
  const ua_is_headless = __headless_ua_patterns.some(p => p.test(ua))
  signals.push({
    signal_id    : 'ua_headless_known',
    triggered    : ua_is_headless,
    score_contrib: ua_is_headless ? 1.0 : 0,
  })

  // - missing or absurdly short UA · weight 0.90 (rarely a real browser; some corp filters strip it). - \\
  const ua_empty = !ua || ua.length < 10
  signals.push({
    signal_id    : 'ua_empty_or_short',
    triggered    : ua_empty,
    score_contrib: ua_empty ? 0.90 : 0,
  })

  // !!! SOFT SIGNALS — header-consistency checks. WEIGHTS TUNED SO NO COMBINATION CAN BLOCK !!! \\
  // - design rule: max possible soft sum (every soft signal fires) MUST stay strictly under          - \\
  // - __block_threshold (0.85). only HARD UA signals (curl / python / headless) trigger a block.     - \\
  // - rationale: each soft signal has a legitimate false-positive mode in dev/LAN/proxy contexts —    - \\
  // -   · sec-ch-ua absent on Chrome 90+ → fine on `http://192.168.x.x` (non-secure context · Chrome   - \\
  // -     legitimately omits sec-ch-ua off secure contexts; `localhost` is secure, LAN IPs aren't).    - \\
  // -   · sec-fetch-* absent on Chrome 90+ → fine when a reverse proxy strips them (Cloudflare / dev    - \\
  // -     server quirks).                                                                                - \\
  // -   · accept-language wildcard → fine on some embedded webviews.                                      - \\
  // - soft signals are persisted for forensics and tuning; they do NOT contribute to block decisions.      - \\
  // - REMOVED probe `accept_empty_or_wildcard` (was 0.30) — fetch() in real browsers defaults Accept       - \\
  // - to `*/*`, so the probe fired on 100% of legitimate /start calls. dead signal.                         - \\

  const chrome_v = __chrome_major(ua)
  const is_chrome_90_plus = chrome_v >= 90

  // - sec-fetch-* absent on a Chrome 90+ UA. weight 0.15. - \\
  const sec_fetch_missing = is_chrome_90_plus && !sec_fetch_s && !sec_fetch_m && !sec_fetch_d
  signals.push({
    signal_id    : 'sec_fetch_missing',
    triggered    : sec_fetch_missing,
    score_contrib: sec_fetch_missing ? 0.15 : 0,
  })

  // - sec-ch-ua-* absent on a Chrome 90+ UA. weight 0.10 (legitimate on non-secure contexts). - \\
  const sec_ch_ua_missing = is_chrome_90_plus && !sec_ch_ua && !sec_ch_plat
  signals.push({
    signal_id    : 'sec_ch_ua_missing',
    triggered    : sec_ch_ua_missing,
    score_contrib: sec_ch_ua_missing ? 0.10 : 0,
  })

  // - sec-ch-ua present but its brand-list disagrees with the UA's Chrome version. weight 0.25      - \\
  // - (highest soft weight — actual forging evidence, not just absence). only fires when both UA    - \\
  // - and sec-ch-ua are non-empty AND their version numbers disagree by more than 1.                 - \\
  let sec_ch_ua_mismatch = false
  if (is_chrome_90_plus && sec_ch_ua && chrome_v > 0) {
    const m = sec_ch_ua.match(/"(?:Chromium|Google Chrome|Microsoft Edge)";v="(\d+)"/)
    if (m) {
      const ch_v = Number(m[1])
      sec_ch_ua_mismatch = Math.abs(ch_v - chrome_v) > 1
    }
  }
  signals.push({
    signal_id    : 'sec_ch_ua_mismatch',
    triggered    : sec_ch_ua_mismatch,
    score_contrib: sec_ch_ua_mismatch ? 0.25 : 0,
  })

  // - accept-language missing entirely. weight 0.20. real browsers always send it. - \\
  const accept_lang_missing = !accept_lang
  signals.push({
    signal_id    : 'accept_lang_missing',
    triggered    : accept_lang_missing,
    score_contrib: accept_lang_missing ? 0.20 : 0,
  })

  // - accept-language wildcard `*`. weight 0.10. curl-style. - \\
  const accept_lang_wildcard = !!accept_lang
                                && !accept_lang.includes('-')
                                && !accept_lang.includes(',')
                                && accept_lang.trim() === '*'
  signals.push({
    signal_id    : 'accept_lang_wildcard',
    triggered    : accept_lang_wildcard,
    score_contrib: accept_lang_wildcard ? 0.10 : 0,
  })

  // - soft-signal max sum: 0.15 + 0.10 + 0.25 + 0.20 + 0.10 = 0.80 · below 0.85 threshold by design. - \\
  // - silence unused-var lint for `accept` (kept in the destructure for future probes / debugging). - \\
  void accept

  // !!! AGGREGATE + CLASSIFY !!! \\

  const score = signals.reduce((acc, s) => acc + s.score_contrib, 0)
  const triggered_ids = signals.filter(s => s.triggered).map(s => s.signal_id)

  let verdict: 'allow' | 'suspect' | 'block' = 'allow'
  if      (score >= __block_threshold)   verdict = 'block'
  else if (score >= __suspect_threshold) verdict = 'suspect'

  let ua_class: bot_verdict['ua_class'] = 'unknown'
  if      (ua_is_automation_lib) ua_class = 'automation_lib'
  else if (ua_is_headless)       ua_class = 'headless'
  else if (is_chrome_90_plus || /Firefox\/|Safari\/|Edg\//.test(ua)) ua_class = 'browser'

  return { score, signals: triggered_ids, verdict, ua_class }

}
