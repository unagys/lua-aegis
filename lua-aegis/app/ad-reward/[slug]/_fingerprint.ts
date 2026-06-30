// - browser-side fingerprint collector. produces a structured payload matching the schema      - \\
// - the server's /init endpoint expects:                                                         - \\
// -   { hash, visitorId, confidence, headless: { score, signals }, webdriver, lies,             - \\
// -     platform, hardwareConcurrency, deviceMemory, languages, pluginsLength,                  - \\
// -     canvasHash, webglVendor, webglRenderer, timezone, timezoneOffset,                       - \\
// -     fpjsComponents: { screenResolution, colorDepth, touchSupport, fonts, audio, vendor,    - \\
// -                       vendorFlavors }, generationTime }                                       - \\
// -                                                                                                - \\
// - hashing is via @noble/hashes/sha256 (pure JS, works in insecure context). canvas + audio +   - \\
// - font probes are computed in parallel for speed; generationTime captures total wall clock.    - \\
// -                                                                                                  - \\
// - this is friction-grade fingerprinting, not FingerprintJS Pro. accuracy ~70-80% across browser - \\
// - profile resets, vs Pro's ~99.5%. trade-off acceptable given $200/mo savings.                   - \\

import { sha256 } from '@noble/hashes/sha2.js'

// !!! TYPES !!! \\

export interface fingerprint_payload {
  hash               : string                          // - 16-char short hash - \\
  visitorId          : string                          // - 32-char full sha256 - \\
  confidence         : number                          // - 0..1 heuristic - \\
  headless           : { score: number; signals: string[] }
  webdriver          : boolean
  lies               : string[]
  platform           : string
  hardwareConcurrency: number
  deviceMemory       : number | null
  languages          : string[]
  pluginsLength      : number
  canvasHash         : string                          // - 16-char short hash of canvas paint - \\
  webglVendor        : string | null
  webglRenderer      : string | null
  timezone           : string
  timezoneOffset     : number
  fpjsComponents     : {
    screenResolution: string
    colorDepth      : number
    touchSupport    : boolean
    fonts           : string[]
    audio           : string | null                     // - audio fingerprint string (may be null on Safari ITP) - \\
    vendor          : string
    vendorFlavors   : string[]
  }
  // - hardware-stable hash · sha256 of signals that DON'T get noised across sessions (canvas + webgl - \\
  // - intentionally excluded — Chromium 147+ adds per-session salt to those, so they're unreliable    - \\
  // - for cross-session correlation). server uses this to detect incognito-cycling: same hw_hash with - \\
  // - multiple distinct visitor_ids in a short window = same device, different fingerprint outputs =   - \\
  // - incognito session rotation. independent of any client-reported is_private flag.                   - \\
  hw_hash            : string                          // - 32-hex sha256 prefix - \\
  // - real-user private/incognito mode · multi-signal scoring (separate axis from `headless`     - \\
  // - which catches automation). Each signal contributes a weight; signals[] is the array of fired - \\
  // - tells, score is the weighted sum (0..1+). Chrome ≥147 closed every single-API detection, so   - \\
  // - we compose many weak tells and rely on the server-side threshold (default 0.5) to block.       - \\
  private_mode       : {
    is_private: boolean
    score     : number
    signals   : string[]
  }
  generationTime     : number                          // - wall-clock ms from start to result - \\
}

// !!! HASH UTILS !!! \\

function __sha256_hex(input: string): string {

  const buf = new TextEncoder().encode(input)
  return Array.from(sha256(buf)).map(b => b.toString(16).padStart(2, '0')).join('')

}

// !!! CANVAS !!! \\

function __canvas_paint(): string {

  try {
    const canvas = document.createElement('canvas')
    canvas.width  = 250
    canvas.height = 50
    const ctx = canvas.getContext('2d')
    if (!ctx) return ''

    ctx.textBaseline = 'top'
    ctx.font         = '14px "Arial"'
    ctx.fillStyle    = '#f60'
    ctx.fillRect(125, 1, 62, 20)
    ctx.fillStyle    = '#069'
    ctx.fillText('lua-aegis 🛡️', 2, 15)
    ctx.fillStyle    = 'rgba(102, 204, 0, 0.7)'
    ctx.fillText('lua-aegis 🛡️', 4, 17)
    return canvas.toDataURL()
  } catch {
    return ''
  }

}

// !!! WEBGL !!! \\

function __webgl(): { vendor: string | null; renderer: string | null } {

  try {
    const c  = document.createElement('canvas')
    const gl = (c.getContext('webgl') ?? c.getContext('experimental-webgl')) as WebGLRenderingContext | null
    if (!gl) return { vendor: null, renderer: null }
    const dbg = gl.getExtension('WEBGL_debug_renderer_info')
    if (!dbg) return { vendor: gl.getParameter(gl.VERSION) as string ?? null, renderer: null }
    return {
      vendor  : (gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)   as string) ?? null,
      renderer: (gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) as string) ?? null,
    }
  } catch {
    return { vendor: null, renderer: null }
  }

}

// !!! AUDIO !!! \\
// - OfflineAudioContext-based fingerprint. produces a stable number string per browser/hardware - \\
// - combo. takes ~50ms. fails silently on Safari ITP (returns null).                             - \\

async function __audio_fingerprint(): Promise<string | null> {

  type OACtor = typeof OfflineAudioContext
  const OAC: OACtor | undefined = (window as unknown as {
    OfflineAudioContext   ?: OACtor
    webkitOfflineAudioContext?: OACtor
  }).OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: OACtor }).webkitOfflineAudioContext
  if (!OAC) return null

  return new Promise<string | null>(resolve => {

    try {
      const ctx = new OAC(1, 5000, 44100)
      const osc = ctx.createOscillator()
      osc.type            = 'triangle'
      osc.frequency.value = 10000

      const comp = ctx.createDynamicsCompressor()
      comp.threshold.value = -50
      comp.knee.value      = 40
      comp.ratio.value     = 12
      comp.attack.value    = 0
      comp.release.value   = 0.25

      osc.connect(comp)
      comp.connect(ctx.destination)
      osc.start(0)

      const timeout = setTimeout(() => resolve(null), 1500)
      ctx.startRendering()
      ctx.oncomplete = (ev: OfflineAudioCompletionEvent) => {
        clearTimeout(timeout)
        try {
          let sum = 0
          const data = ev.renderedBuffer.getChannelData(0)
          for (let i = 4500; i < 5000; i++) sum += Math.abs(data[i])
          resolve(String(sum))
        } catch {
          resolve(null)
        }
      }
    } catch {
      resolve(null)
    }

  })

}

// !!! FONTS !!! \\
// - probe a curated short list. real FPJS probes ~50 fonts; we probe ~12 highest-signal ones to  - \\
// - keep render cost low. test by comparing measureText() vs a baseline font.                    - \\

const __test_fonts = [
  'Arial', 'Arial Unicode MS', 'Calibri', 'Comic Sans MS', 'Courier', 'Courier New',
  'Georgia', 'Gill Sans', 'Helvetica', 'Helvetica Neue', 'Menlo', 'Monaco',
  'Tahoma', 'Times', 'Times New Roman', 'Verdana',
]

function __detect_fonts(): string[] {

  try {
    const baseline_fonts = ['monospace', 'sans-serif', 'serif']
    const test_string    = 'mmmmmmmmmmlli'
    const test_size      = '72px'

    const body   = document.body
    const span   = document.createElement('span')
    span.style.fontSize        = test_size
    span.style.position        = 'absolute'
    span.style.left            = '-9999px'
    span.style.top             = '-9999px'
    span.style.visibility      = 'hidden'
    span.style.whiteSpace      = 'nowrap'
    span.innerText = test_string
    body.appendChild(span)

    // - measure baseline widths/heights per baseline font - \\
    const baseline: Record<string, { w: number; h: number }> = {}
    for (const bf of baseline_fonts) {
      span.style.fontFamily = bf
      baseline[bf] = { w: span.offsetWidth, h: span.offsetHeight }
    }

    const detected: string[] = []
    for (const font of __test_fonts) {
      let match = false
      for (const bf of baseline_fonts) {
        span.style.fontFamily = `'${font}',${bf}`
        if (span.offsetWidth !== baseline[bf].w || span.offsetHeight !== baseline[bf].h) {
          match = true
          break
        }
      }
      if (match) detected.push(font)
    }
    body.removeChild(span)
    return detected
  } catch {
    return []
  }

}

// !!! VENDOR FLAVORS !!! \\

function __vendor_flavors(): string[] {

  const w = window as unknown as Record<string, unknown>
  const flavors: string[] = []
  if ('chrome' in w) flavors.push('chrome')
  if ('safari' in w) flavors.push('safari')
  if ((w.opr as { addons?: unknown })?.addons) flavors.push('opera')
  if (w.opera) flavors.push('opera')
  if ('InstallTrigger' in w) flavors.push('firefox')
  if ('netscape' in w && /Firefox/.test(navigator.userAgent)) flavors.push('firefox')
  return flavors

}

// !!! PRIVATE / INCOGNITO MODE DETECTION !!! \\
// -                                                                                                - \\
// - Modern Chrome (≥133) shipped chrome://flags/#predictable-reported-quota which makes              - \\
// - navigator.storage.estimate() return `usage + 10 GiB` IDENTICALLY in normal AND incognito —       - \\
// - the storage-quota tell that detectIncognito.js and every public lib relied on is now dead on     - \\
// - bleeding-edge Chrome. Refs:                                                                       - \\
// -   · blink-dev PSA: groups.google.com/a/chromium.org/g/blink-dev/c/7q0YGQNVkjs                     - \\
// -   · detectIncognito issue #49: github.com/Joe12387/detectIncognito/issues/49                      - \\
// -                                                                                                    - \\
// - The Chromium PSA EXPLICITLY excluded QuotaExceededError behavior from the mitigation. So while    - \\
// - the REPORTED quota lies (always 10 GiB), the ACTUAL quota still enforces — incognito caps at      - \\
// - ~120 MiB physical, normal mode has hundreds of GB. We probe this via OPFS SyncAccessHandle:       - \\
// - stream ~130 MiB of bytes; if the write throws under 120 MiB it's incognito; if it completes the   - \\
// - full budget it's normal mode.                                                                      - \\
// -                                                                                                    - \\
// - Layered detectors so older browsers also get caught cheaply:                                       - \\
// -   1. storage.estimate quota < 1 GiB        — Chrome <133, Firefox all, Safari ≥17 (cheap)         - \\
// -   2. Safari <17 openDatabase throw          — Safari-only legacy                                    - \\
// -   3. Chrome <117 webkitRequestFileSystem   — older Chrome only                                    - \\
// -   4. OPFS quota exhaustion probe           — Chrome ≥133 (the expensive one, ~1-2 s, 130 MiB)     - \\

const __OPFS_PROBE_CHUNK_BYTES   = 8 * 1024 * 1024     // - 8 MiB per write, low memory footprint    - \\
const __OPFS_PROBE_MAX_BYTES     = 130 * 1024 * 1024   // - 130 MiB total · just past Chrome incog cap - \\
const __OPFS_PROBE_TIMEOUT_MS    = 2000                // - hard ceiling so the probe never stalls   - \\

/**
 * @description probe the browser's ACTUAL storage quota by streaming bytes into the Origin Private
 *   File System. Chromium 133+ lies about the reported quota but still enforces the real one — so
 *   incognito throws QuotaExceededError at ~120 MiB while normal mode soaks the full 130 MiB write.
 *   uses SyncAccessHandle for speed + low memory (8 MiB buffer reused). 2 s budget; if we exceed
 *   that without an error, treat as inconclusive (assume not private) to avoid false-positives on
 *   slow devices. always cleans up the probe file even on error.
 * @returns {Promise<{ exhausted: boolean; bytes: number }>}  exhausted=true → likely private
 */
async function __probe_opfs_quota_limit(): Promise<{ exhausted: boolean; bytes: number }> {

  if (typeof navigator === 'undefined'
      || !navigator.storage
      || typeof navigator.storage.getDirectory !== 'function') {
    return { exhausted: false, bytes: 0 }
  }

  const probe_name = `__aegis_pmt_${Math.random().toString(36).slice(2, 9)}.bin`
  let root: FileSystemDirectoryHandle | null = null
  let handle_close: (() => void) | null = null
  let bytes_written = 0
  const deadline = performance.now() + __OPFS_PROBE_TIMEOUT_MS

  try {
    root = await navigator.storage.getDirectory()
    const file_handle = await root.getFileHandle(probe_name, { create: true })
    // - SyncAccessHandle is only on a dedicated worker spec-wise, but Chrome / Firefox / Safari      - \\
    // - all expose it on the main thread for OPFS. fall back to writable stream if not present.      - \\
    // - structural type · FileSystemSyncAccessHandle isn't in lib.dom yet across all TS versions.    - \\
    interface __SAH {
      write(buf: ArrayBufferView, opts?: { at?: number }): number
      close(): void
    }
    const fh = file_handle as FileSystemFileHandle & {
      createSyncAccessHandle?: () => Promise<__SAH>
    }

    if (typeof fh.createSyncAccessHandle === 'function') {
      const sah = await fh.createSyncAccessHandle()
      handle_close = () => { try { sah.close() } catch { /* swallow */ } }
      const buf = new Uint8Array(__OPFS_PROBE_CHUNK_BYTES)
      // - one randomized byte per chunk so the engine can't dedupe zero pages and over-report write. - \\
      while (bytes_written < __OPFS_PROBE_MAX_BYTES && performance.now() < deadline) {
        buf[0] = Math.floor(Math.random() * 256)
        try {
          sah.write(buf, { at: bytes_written })
          bytes_written += __OPFS_PROBE_CHUNK_BYTES
        } catch {
          // - QuotaExceededError (or similar) · we hit the real quota wall - \\
          return { exhausted: true, bytes: bytes_written }
        }
      }
    } else {
      // - fallback path: createWritable stream. slower but works in environments without SAH. - \\
      const writable = await fh.createWritable()
      try {
        while (bytes_written < __OPFS_PROBE_MAX_BYTES && performance.now() < deadline) {
          const buf = new Uint8Array(__OPFS_PROBE_CHUNK_BYTES)
          buf[0] = Math.floor(Math.random() * 256)
          try {
            await writable.write(buf)
            bytes_written += __OPFS_PROBE_CHUNK_BYTES
          } catch {
            try { await writable.close() } catch { /* swallow */ }
            return { exhausted: true, bytes: bytes_written }
          }
        }
        await writable.close()
      } catch {
        try { await writable.close() } catch { /* swallow */ }
        return { exhausted: true, bytes: bytes_written }
      }
    }

    return { exhausted: false, bytes: bytes_written }

  } catch {
    return { exhausted: false, bytes: bytes_written }
  } finally {
    if (handle_close) handle_close()
    // - cleanup: drop the probe file. fire-and-forget; failure to delete doesn't impair detection. - \\
    if (root) {
      try { await root.removeEntry(probe_name) } catch { /* swallow */ }
    }
  }

}

// !!! WEIGHTED SIGNAL SCORING !!! \\
// -                                                                                                - \\
// - Chrome ≥147 closed every single deterministic detection. Replacement strategy: capture many    - \\
// - WEAK signals and combine via weighted score. Each signal alone is unreliable, but the union of  - \\
// - 4-5 of them is unlikely to fire for a normal user.                                                - \\
// -                                                                                                    - \\
// - Weight categories:                                                                                  - \\
// -   · DETERMINISTIC (1.00) — single firing implies private with very high confidence. Built-in       - \\
// -     trust because we know the browser leak it exploits.                                             - \\
// -   · STRONG_HEURISTIC (0.30) — uncommon outside private mode, but possible (e.g. user revoked      - \\
// -     all permissions).                                                                                - \\
// -   · WEAK_HEURISTIC (0.15) — common in fresh / privacy-conscious users too. Only useful in         - \\
// -     combinations of 3+.                                                                              - \\
// -                                                                                                    - \\
// - Server threshold: 0.50. Owner can future-tune per-reward via a new setting; for now, hardcoded.    - \\

const __SIGNAL_THRESHOLD = 0.50

interface __signal_def { name: string; weight: number; fired: boolean }

/**
 * @description detect Canvas Noise — privacy-hardened browsers (Brave farbling, Tor canvas
 *   randomization, Chromium 147+ incognito canvas-noising) add per-pixel jitter to canvas reads.
 *   Test: fill a 50×50 solid red rect, read pixels back via getImageData, check whether every
 *   pixel is EXACTLY (255, 0, 0, 255). Any deviation = noise present. Secondary check: toDataURL()
 *   twice in a row — should be byte-identical on normal browsers; differs if per-read noise active.
 *   Per Chromium spec the noise is per-origin-per-session salt, so this is a "session has noise
 *   applied" signal, not a per-read tell. Fast (<5 ms), sync, no side effects.
 * @returns {boolean}  true if canvas behaves non-deterministically (likely private / privacy mode)
 */
function __detect_canvas_noise(): boolean {

  try {
    const canvas = document.createElement('canvas')
    canvas.width  = 50
    canvas.height = 50
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return false

    // - solid red fill · zero noise expected on normal browsers. - \\
    ctx.fillStyle = 'rgb(255, 0, 0)'
    ctx.fillRect(0, 0, 50, 50)

    // !!! method 1 · pixel-level deviation check !!! \\
    const data = ctx.getImageData(0, 0, 50, 50).data
    let deviation_count = 0
    for (let i = 0; i < data.length; i += 4) {
      // - allow alpha to vary by ±1 due to legitimate sub-pixel rendering on some GPUs - \\
      if (data[i] !== 255 || data[i + 1] !== 0 || data[i + 2] !== 0) {
        deviation_count += 1
        // - early exit if we see meaningful noise (5+ pixels off) — saves cycles on heavy noise. - \\
        if (deviation_count > 5) return true
      }
    }
    if (deviation_count > 0) return true

    // !!! method 2 · toDataURL stability check across two consecutive reads !!! \\
    const url_a = canvas.toDataURL()
    const url_b = canvas.toDataURL()
    if (url_a !== url_b) return true

    return false
  } catch {
    return false
  }

}

/**
 * @description WebRTC mDNS host-candidate probe. Per IETF draft-mmusic-mdns-ice-candidates §3.3.4
 *   "Browsers SHOULD NOT register mDNS names for WebRTC applications running in a [...] private
 *   browsing context." Chrome implements this — normal mode emits `{uuid}.local` host candidates,
 *   incognito emits NONE (mDNS suppressed AND raw IPs withheld for privacy).
 *
 *   Probe uses Google's public STUN to FORCE srflx candidate gathering — gives us a reliable
 *   "connectivity proof" signal that fires in both modes, so we can distinguish:
 *     · Normal mode  → mDNS `.local` host + srflx candidates
 *     · Incognito    → srflx only (no host, no mDNS leak)
 *     · Firewalled   → nothing (correctly NOT classified as incognito)
 *
 *   Returns `{ verdict, diag }`:
 *     · verdict = true when srflx WAS observed (connectivity worked) AND no mDNS hostname seen.
 *     · diag    = "h{N}m{M}s{S}" host/mdns/srflx counts, persisted in private_sigs for forensic
 *                 tuning so we can see exactly what fired without redeploying.
 *
 *   Un-patchable because reverting it would re-leak local IPs to JavaScript — the very privacy
 *   guarantee mDNS suppression was added to provide. Chromium's privacy team won't undo that.
 * @param {number} timeout_ms  hard ceiling on the probe (default 2000 ms)
 * @returns {Promise<{ verdict: boolean; diag: string }>}
 */
async function __detect_webrtc_mdns_absence(timeout_ms = 2000): Promise<{ verdict: boolean; diag: string }> {

  if (typeof RTCPeerConnection === 'undefined') return { verdict: false, diag: 'no_rtc' }

  return new Promise(resolve => {

    let host_count  = 0
    let mdns_count  = 0
    let srflx_count = 0
    let settled     = false

    const settle = () => {
      if (settled) return
      settled = true
      try { pc.close() } catch { /* swallow */ }
      const diag = `h${host_count}m${mdns_count}s${srflx_count}`
      // - signal fires when: STUN connectivity proven (srflx_count > 0) AND no mDNS host candidate. - \\
      // - this rules out firewalled networks (no srflx) AND normal-mode browsers (mDNS present).    - \\
      const verdict = srflx_count > 0 && mdns_count === 0
      resolve({ verdict, diag })
    }

    let pc: RTCPeerConnection
    try {
      // - Google's public STUN · reliable, no auth, free. Forces srflx candidate generation so we   - \\
      // - can tell "incognito" (srflx but no host) apart from "firewall" (nothing at all).           - \\
      pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      })
    } catch {
      resolve({ verdict: false, diag: 'rtc_construct_err' })
      return
    }

    const timer = setTimeout(settle, timeout_ms)

    pc.onicecandidate = ev => {
      const c = ev.candidate
      if (!c || !c.candidate) {
        clearTimeout(timer)
        settle()
        return
      }
      // - SDP candidate format: "candidate:foundation component protocol priority address port typ <type> …" - \\
      const fields = c.candidate.split(' ')
      const type_idx = fields.indexOf('typ')
      const cand_type = type_idx >= 0 ? fields[type_idx + 1] : ''
      const addr = fields[4] ?? ''

      if (cand_type === 'host') {
        host_count += 1
        if (addr.endsWith('.local')) mdns_count += 1
      } else if (cand_type === 'srflx') {
        srflx_count += 1
      }
    }

    try {
      pc.createDataChannel('aegis_pmt')
      pc.createOffer()
        .then(offer => pc.setLocalDescription(offer))
        .catch(() => { /* swallow · timeout handles cleanup */ })
    } catch {
      clearTimeout(timer)
      settle()
    }

  })

}

/**
 * @description detect browser-extension presence. Chrome **disables ALL extensions by default in
 *   incognito mode** — only ones the user explicitly toggled "Allow in Incognito" run there. Since
 *   most regular Chrome users have ≥ 1 extension (adblocker, password manager, Grammarly, Dark
 *   Reader, etc.) that injects DOM markers, the COMPLETE ABSENCE of any extension signal is a
 *   strong "this is incognito OR a fresh extensionless profile" tell.
 *
 *   Probes (any one positive → extensions are running, NOT incognito):
 *     1. Adblocker via bait div — adblockers hide elements with ad-like classes.
 *     2. Password manager DOM markers — LastPass/1Password/Bitwarden tag inputs.
 *     3. Grammarly extension element.
 *     4. Dark Reader CSS class on documentElement.
 *     5. DOM size delta after 250 ms — any extension injecting content scripts changes outerHTML
 *        length asynchronously after page load.
 *
 *   Returns `{ extensions_present, diag }` so we can persist exactly which probe found something.
 *   `extensions_present = false` is the incognito-tell case.
 *
 *   Latency: ~250 ms total (the DOM-delta probe needs that wait). Worth it.
 * @returns {Promise<{ extensions_present: boolean; diag: string }>}
 */
async function __detect_extension_presence(): Promise<{ extensions_present: boolean; diag: string }> {

  const tells: string[] = []

  try {
    const w = window as unknown as Record<string, unknown>
    const doc_root = document.documentElement
    const has = (sel: string): boolean => { try { return !!document.querySelector(sel) } catch { return false } }
    const win = (key: string): boolean => key in w && w[key] !== undefined && w[key] !== null

    // !!! 1. ADBLOCKER · two baits (div + real adsbygoogle <ins>), read via poll below !!! \\
    const bait = document.createElement('div')
    bait.className = 'adsbox ads ad-banner pub_300x250 textads adsbygoogle ad-placement adsense ad_unit ad-slot'
    bait.style.cssText = 'position:absolute;left:-9999px;top:-9999px;width:100px;height:100px;display:block;'
    bait.innerHTML = '&nbsp;'
    document.body.appendChild(bait)

    // - second bait · the real AdSense <ins class="adsbygoogle"> that EasyList / uBlock cosmetic-hide - \\
    // - hardest. catches blockers that skip our div's class soup. - \\
    const bait_ins = document.createElement('ins')
    bait_ins.className = 'adsbygoogle'
    bait_ins.style.cssText = 'position:absolute;left:-9999px;top:-9999px;width:100px;height:100px;display:block;'
    document.body.appendChild(bait_ins)

    // !!! 2. PASSWORD MANAGERS · DOM markers + global hooks !!! \\
    if (has('[data-lastpass-icon-root]'))                          tells.push('lastpass')
    if (has('[data-lpignore]'))                                     tells.push('lastpass_lp')
    if (has('[data-com-onepassword-filled]'))                      tells.push('1password')
    if (has('[data-onepassword-extension]'))                        tells.push('1password_ext')
    if (has('com-1password-button'))                                tells.push('1password_btn')
    if (has('[data-bwignore]'))                                     tells.push('bitwarden')
    if (has('[data-bw-form-id]'))                                   tells.push('bitwarden_form')
    if (has('[data-dashlane-rid]'))                                 tells.push('dashlane')
    if (has('[data-dashlane-shadowhost]'))                          tells.push('dashlane_shadow')
    if (has('[data-kpxc-id]'))                                      tells.push('keepassxc')
    if (has('[data-roboform]'))                                     tells.push('roboform')
    if (has('[data-np-checked]') || has('[data-np-uid]'))          tells.push('nordpass')
    if (has('[data-kdbx]'))                                         tells.push('keepass')
    if (has('cb-form-id'))                                          tells.push('keeper')
    if (has('[data-zoho-vault]'))                                   tells.push('zoho_vault')

    // !!! 3. GRAMMAR / WRITING ASSISTANTS !!! \\
    if (has('grammarly-extension'))                                 tells.push('grammarly')
    if (has('grammarly-desktop-integration'))                       tells.push('grammarly_desktop')
    if (has('[data-grammarly-shadow-root]'))                        tells.push('grammarly_shadow')
    if (has('[data-gramm]'))                                        tells.push('grammarly_attr')
    if (has('[data-gramm_editor]'))                                 tells.push('grammarly_editor')
    if (has('lt-button'))                                           tells.push('languagetool')
    if (has('[data-lt-tab-id]'))                                    tells.push('languagetool_tab')

    // !!! 4. DARK MODE / STYLING !!! \\
    if (doc_root.classList.contains('darkreader'))                  tells.push('darkreader')
    if (has('style[data-darkreader]'))                              tells.push('darkreader_style')
    if (has('meta[name="darkreader-lock"]'))                        tells.push('darkreader_meta')
    if (has('style[data-stylus]'))                                  tells.push('stylus')
    if (has('style[data-stylebot]'))                                tells.push('stylebot')
    if (has('html[data-darkmode]'))                                 tells.push('darkmode_ext')
    if (has('night-eye-extension'))                                 tells.push('night_eye')

    // !!! 5. SHOPPING / COUPONS / CASHBACK !!! \\
    if (has('#honey-extension'))                                    tells.push('honey')
    if (has('iframe[src*="paypal.com/honey"]'))                     tells.push('honey_iframe')
    if (has('[data-rakuten-extension]'))                            tells.push('rakuten')
    if (has('[id^="capital-one-shopping-"]'))                       tells.push('capital_one_shopping')
    if (has('[id^="amzn-ext-"]'))                                   tells.push('amazon_assistant')
    if (has('[data-wikibuy]') || has('[data-coupert]'))             tells.push('coupon_ext')

    // !!! 6. AI ASSISTANTS / CHATGPT EXTS !!! \\
    if (has('[data-chatgpt-injected]'))                             tells.push('chatgpt_ext')
    if (has('[data-monica-injected]') || has('monica-extension'))   tells.push('monica')
    if (has('[data-sider]') || has('sider-extension'))              tells.push('sider')
    if (has('[data-merlin]') || has('merlin-extension'))            tells.push('merlin')
    if (has('[data-composeai]'))                                    tells.push('compose_ai')
    if (has('[data-glasp]'))                                        tells.push('glasp')

    // !!! 7. CRYPTO WALLETS / WEB3 (inject window globals) !!! \\
    if (win('ethereum'))                                            tells.push('eth_wallet')
    if (win('solana'))                                              tells.push('solana_wallet')
    if (win('phantom'))                                             tells.push('phantom')
    if (win('coinbaseWalletExtension') || win('coinbaseSolana'))    tells.push('coinbase_wallet')
    if (win('trustwallet') || win('trustWallet'))                   tells.push('trust_wallet')
    if (win('braveSolana') || win('braveEthereum'))                 tells.push('brave_wallet')
    if (win('rabby'))                                               tells.push('rabby')
    if (win('okxwallet') || win('okexchain'))                       tells.push('okx_wallet')
    if (win('keplr'))                                               tells.push('keplr')
    if (win('bitkeep') || win('isBitKeep'))                         tells.push('bitkeep')

    // !!! 8. DEV TOOLS / FRAMEWORKS HOOK !!! \\
    if (win('__REACT_DEVTOOLS_GLOBAL_HOOK__'))                      tells.push('react_devtools')
    if (win('__VUE_DEVTOOLS_GLOBAL_HOOK__'))                        tells.push('vue_devtools')
    if (win('__REDUX_DEVTOOLS_EXTENSION__'))                        tells.push('redux_devtools')
    if (win('__APOLLO_CLIENT__'))                                   tells.push('apollo_devtools')
    if (win('ng') && has('[ng-version]'))                           tells.push('angular_devtools')

    // !!! 9. PRIVACY / SECURITY EXTS !!! \\
    if (has('[data-ddg-extension]'))                                tells.push('ddg_privacy')
    if (win('__GHOSTERY__'))                                        tells.push('ghostery')
    if (has('iframe[src*="privacybadger"]'))                        tells.push('privacy_badger')
    if (doc_root.classList.contains('adguard-content-blocker-suppress')) tells.push('adguard')
    if (has('adguard-extension-content-script'))                    tells.push('adguard_cs')

    // !!! 10. NOTES / SAVE / BOOKMARKS !!! \\
    if (has('[data-notion-web-clipper]'))                           tells.push('notion_clipper')
    if (has('[data-evernote]') || has('div[id^="evernote-"]'))      tells.push('evernote_clipper')
    if (has('div[id^="pocket-extension-"]'))                        tells.push('pocket')
    if (has('[data-instapaper]'))                                   tells.push('instapaper')

    // !!! 11. VIDEO / MEDIA HELPERS !!! \\
    if (has('[data-vdh]'))                                          tells.push('video_dl_helper')
    if (has('[data-eyt]') || has('enhancer-for-youtube'))           tells.push('enhancer_yt')
    if (has('[data-sponsorblock]'))                                 tells.push('sponsorblock')
    if (has('div[id^="ytdl-"]'))                                    tells.push('youtube_dl_ext')

    // !!! 12. TRANSLATION (browser-injected iframes/elements) !!! \\
    if (has('iframe.goog-te-banner-frame'))                         tells.push('google_translate')
    if (has('div.goog-te-spinner-pos'))                             tells.push('google_translate_spinner')
    if (has('div[id^="immersive-translate-"]'))                     tells.push('immersive_translate')
    if (has('mate-translate-frame'))                                tells.push('mate_translate')

    // - NOTE: dropped the window.uBlockOrigin / window.AdBlock global sniff — `set-constant` scriptlets - \\
    // - neutralize (and can INVERT) it, so it's ~zero-value and a false-signal risk. real detection is   - \\
    // - the cosmetic + network + bait-js trio below, scored ≥2 server-side.                              - \\

    // - network-level adblock bait · same-origin so the CSP connect-src 'self' permits it. network    - \\
    // - blockers (uBlock / AdGuard / Brave Shields) drop requests by URL *pattern* — an ad-keyword     - \\
    // - path — even first-party, and fire BEFORE the cosmetic anti-anti-adblock filters that un-hide   - \\
    // - our bait divs. so this catches blockers the cosmetic probe misses + makes the detector much    - \\
    // - harder to bypass (defeating it now means whitelisting us, which is the goal). DNS blockers      - \\
    // - (Pi-hole / NextDNS) match ad domains only, never our origin → known structural gap.            - \\
    // - returns {ms,ok}: ok=false = request DROPPED; ok=true = ANY response (404 / opaque redirect —    - \\
    // - redirect:'manual' keeps a 3xx from rejecting under connect-src 'self'). ms = round-trip time.   - \\
    // - timing matters: a prevent-fetch / no-fetch-if scriptlet fakes a SUCCESS but returns it in <5 ms - \\
    // - vs a real same-origin round-trip (~20-30 ms), so an instant "ok" is itself a block tell.        - \\
    const __net_probe = async (path: string): Promise<{ ms: number; ok: boolean }> => {

      const t0 = performance.now()
      let ok = false
      try {
        await fetch(`${location.origin}${path}?_=${Date.now()}`, { method: 'GET', cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(800) })
        ok = true
      } catch { ok = false }
      return { ms: performance.now() - t0, ok }

    }

    // - kicked off HERE so the round-trips overlap the ~540 ms cosmetic poll below → near-zero added   - \\
    // - latency for the non-blocked majority. verdicts awaited after the poll. both probes hit the SAME - \\
    // - real served ad-keyword file (public/pagead/adframe/show_ads_ad_banner.js): a non-blocked user   - \\
    // - gets a clean 200 round-trip + the flag sets; a blocker drops it by URL pattern.                  - \\
    const __bait_path  = '/pagead/adframe/show_ads_ad_banner.js'
    const __net_bait_p = __net_probe(__bait_path)                                   // - ad-keyword path · filter-list bait - \\

    // - bait JS *file* · stronger than the fetch probe: the served script sets window.__azk1 when it    - \\
    // - runs; a network blocker drops the SCRIPT LOAD by pattern so the flag never sets — there's no    - \\
    // - request to fake-success. injected via createElement so CSP strict-dynamic propagates trust from - \\
    // - this nonce'd bundle. flag absent after a bounded wait = blocked → 'adblock_js' tell.            - \\
    const __js_bait_p  = new Promise<void>(resolve => {
      try {
        const sc   = document.createElement('script')
        sc.src     = `${location.origin}${__bait_path}?s=${Date.now()}`
        sc.async   = true
        sc.onload  = () => resolve()
        sc.onerror = () => resolve()                  // - network-blocked → onerror, flag stays unset - \\
        document.head.appendChild(sc)
        setTimeout(resolve, 700)                       // - safety: resolve even if neither event fires - \\
      } catch { resolve() }
    })

    // - adblocker verdict · POLL both baits up to ~540 ms, early-exit on first hide. the old fixed   - \\
    // - 250 ms read raced cosmetic-filter timing (uBlock/AdGuard apply on DOM mutation, non-determi- - \\
    // - nistic) so it often read before the bait was hidden → false negative ("kadang ga work").     - \\
    const __bait_hidden = (el: HTMLElement): boolean => {

      const cs = window.getComputedStyle(el)
      return el.offsetHeight === 0
          || el.offsetParent === null
          || cs.display === 'none'
          || cs.visibility === 'hidden'
          || el.parentNode === null

    }
    let bait_hidden = false
    for (let i = 0; i < 6 && !bait_hidden; i++) {
      await new Promise<void>(r => setTimeout(r, 90))
      bait_hidden = __bait_hidden(bait) || __bait_hidden(bait_ins)
    }
    if (bait_hidden) tells.push('adblock')

    // - resolve the bait JS file (it overlapped the poll): flag set = the script loaded (ads allowed), - \\
    // - absent = the load was dropped / replaced by a noop stub. one of the ≥2 signals the server scores. - \\
    await __js_bait_p
    if (!w['__azk1']) tells.push('adblock_js')

    // - resolve the network bait (it overlapped the poll). two block shapes, BOTH confirmed against a  - \\
    // - same-origin control so a network blip / fast-cache / coarsened clock can't false-positive (the - \\
    // - non-blocked majority never reaches the control fetch):                                          - \\
    // -   (a) DROPPED      → bait.ok=false while control reachable = classic network-filter block.       - \\
    // -   (b) FAKE success → bait.ok=true but settled <5 ms while the control took a real round-trip     - \\
    // -       (≥8 ms) = a prevent-fetch scriptlet returned a synthetic instant response. if the clock    - \\
    // -       is coarsened (Firefox RFP) BOTH read ~0 → control fails the ≥8 ms test → no false tell.    - \\
    const net_bait = await __net_bait_p
    let net_block  = false
    if (!net_bait.ok) {
      const ctrl = await __net_probe('/req/_rc_health_ping.js')
      net_block  = ctrl.ok
    } else if (net_bait.ms < 5) {
      const ctrl = await __net_probe('/req/_rc_health_ping.js')
      net_block  = ctrl.ok && ctrl.ms >= 8
    }
    if (net_block) tells.push('adblock_net')

    try { bait.remove(); bait_ins.remove() } catch { /* swallow */ }

    return {
      extensions_present: tells.length > 0,
      diag              : tells.length > 0 ? tells.join('+') : 'none',
    }
  } catch {
    return { extensions_present: false, diag: 'probe_err' }
  }

}

/**
 * @description detect a userscript manager / link-bypass userscript active in the page (izen.lol-
 *   style). distinct from __detect_extension_presence (privacy axis) — this targets the bypass
 *   userscripts that resolve locker links client-side. HONEST LIMITS: this is SPOOFABLE (a userscript
 *   running in @sandbox page mode could patch these probes) and only sees page-context scripts —
 *   Tampermonkey's default @sandbox isolated mode hides GM_* from us. So it catches NAIVE page-mode
 *   bypass userscripts; isolated-sandbox scripts and the manual copy-paste flow evade it. The server
 *   treats the result as a SOFT signal (persist + log, opt-in block), never a hard gate by default.
 * @returns {{ present: boolean; diag: string }} same shape as the extension probe (joined tells)
 */
function __detect_userscript(): { present: boolean; diag: string } {

  const tells: string[] = []

  try {
    const w   = window as unknown as Record<string, unknown>
    const win = (key: string): boolean => key in w && w[key] !== undefined && w[key] !== null

    // - 1. userscript-manager GM_* APIs · exposed to the page ONLY in @sandbox page mode. their      - \\
    // -    presence means a userscript is running in this page's JS context (no legit reason here).   - \\
    const __gm_apis = ['GM_info', 'GM_xmlhttpRequest', 'GM_setValue', 'GM_getValue', 'GM_addStyle',
                       'GM_registerMenuCommand', 'GM_setClipboard', 'GM_openInTab']
    const __gm_hit  = __gm_apis.find(k => win(k))
    if (__gm_hit)            tells.push(`gm:${__gm_hit}`)
    if (win('unsafeWindow')) tells.push('unsafe_window')

    // - manager name from GM_info.scriptHandler (Tampermonkey / Violentmonkey / Greasemonkey) - \\
    const __gm_info = w.GM_info as { scriptHandler?: string } | undefined
    if (__gm_info && typeof __gm_info.scriptHandler === 'string') {
      tells.push(`mgr:${__gm_info.scriptHandler.toLowerCase().replace(/[^a-z]/g, '').slice(0, 14)}`)
    }

    // - 2. izen-specific · its userscript stashes the original locker URL in window.name before       - \\
    // -    bouncing to izen.lol. a stray http(s) URL in window.name on our page = strong tell (our    - \\
    // -    flow never sets it). cross-origin nav clears window.name, so this fires rarely but is       - \\
    // -    near-zero-FP when it does.                                                                  - \\
    if (typeof window.name === 'string' && /^https?:\/\//i.test(window.name.trim())) tells.push('winname_url')

    // - 3. known bypass DOM/iframe injection (izen widget). querySelector guarded — never throws out. - \\
    const has = (sel: string): boolean => { try { return !!document.querySelector(sel) } catch { return false } }
    if (has('iframe[src*="izen.lol"]') || has('[id*="izen-"]')) tells.push('dom:izen')

  } catch { /* detection must never break the fingerprint - \\ */ }

  return { present: tells.length > 0, diag: tells.length > 0 ? tells.join('+') : 'none' }

}

async function __collect_private_signals(): Promise<__signal_def[]> {

  const out: __signal_def[] = []
  const w = window as unknown as {
    openDatabase           ?: (n: string, v: string, d: string, s: number) => unknown
    webkitRequestFileSystem ?: (t: number, s: number, ok: () => void, fail: () => void) => void
  }

  // !!! 1. DETERMINISTIC · navigator.storage.estimate quota (Chrome <133, Firefox, Safari ≥17) !!! \\
  let quota_low = false
  if ('storage' in navigator && typeof navigator.storage.estimate === 'function') {
    try {
      const { quota = 0 } = await navigator.storage.estimate()
      // - desktop: <1 GiB quota strongly implies incognito. mobile: a normal phone with little free   - \\
      // - disk legitimately reports <1 GiB, so use a much lower floor that only real mobile incognito - \\
      // - (quota capped to a small fraction) trips — kills the honest-low-disk-phone false positive.  - \\
      // - real mobile incognito that clears this floor is still caught by the OPFS-exhaustion probe.  - \\
      const __is_mobile = /Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(navigator.userAgent)
      const __floor     = __is_mobile ? 200 * 1024 * 1024 : 1_073_741_824
      quota_low = quota > 0 && quota < __floor
    } catch { /* swallow */ }
  }
  out.push({ name: 'quota_low', weight: 1.00, fired: quota_low })

  // !!! 2. DETERMINISTIC · Safari <17 openDatabase throw !!! \\
  let safari_opendb = false
  if (typeof w.openDatabase === 'function'
      && /Safari/i.test(navigator.userAgent)
      && !/Chrome|Chromium|Edg/i.test(navigator.userAgent)) {
    try { w.openDatabase('aegis_pmt', '1', 'private-mode-test', 1) }
    catch { safari_opendb = true }
  }
  out.push({ name: 'safari_opendatabase_throw', weight: 1.00, fired: safari_opendb })

  // !!! 3. DETERMINISTIC · Chrome <117 webkitRequestFileSystem error !!! \\
  let chrome_fs_blocked = false
  if (typeof w.webkitRequestFileSystem === 'function') {
    chrome_fs_blocked = await new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), 300)
      w.webkitRequestFileSystem!(
        0, 100,
        () => { clearTimeout(timer); resolve(false) },
        () => { clearTimeout(timer); resolve(true) },
      )
    })
  }
  out.push({ name: 'chrome_filesystem_blocked', weight: 1.00, fired: chrome_fs_blocked })

  // !!! 4. DETERMINISTIC · OPFS quota exhaustion (Chrome ≥133 still enforces actual cap) !!! \\
  // - skip if any earlier deterministic already fired — saves the ~1-2 s + 130 MiB write. - \\
  let opfs_exhausted = false
  if (!quota_low && !safari_opendb && !chrome_fs_blocked) {
    try {
      const { exhausted, bytes } = await __probe_opfs_quota_limit()
      opfs_exhausted = exhausted && bytes < 120 * 1024 * 1024
    } catch { /* swallow */ }
  }
  out.push({ name: 'opfs_quota_exhausted', weight: 1.00, fired: opfs_exhausted })

  // !!! 5. INFORMATIONAL (weight 0) · navigator.storage.persisted() · INVERTED on Chrome 147+:    - \\
  // !!!     Chrome LIES in incognito to defeat detection (returns true) while returning the truth - \\
  // !!!     (false) in normal mode. The signal was firing for NORMAL users, not incognito ones —   - \\
  // !!!     classic privacy-protection trap. Kept for forensic data only.                          - \\
  let storage_not_persisted = false
  if ('storage' in navigator && typeof navigator.storage.persisted === 'function') {
    try { storage_not_persisted = !(await navigator.storage.persisted()) }
    catch { /* swallow */ }
  }
  out.push({ name: 'storage_not_persisted', weight: 0, fired: storage_not_persisted })

  // !!! 6. INFORMATIONAL (weight 0) · persistent-storage permission state · SAME INVERSION as #5. !!! \\
  // !!!     Chrome incognito reports 'granted'; normal users w/o prior grant report 'prompt' →    !!! \\
  // !!!     fires for normal users, not incognito. Kept for forensic data only.                    !!! \\
  let perm_persist_prompt = false
  if ('permissions' in navigator && typeof navigator.permissions.query === 'function') {
    try {
      const p = await navigator.permissions.query({ name: 'persistent-storage' as PermissionName })
      perm_persist_prompt = p.state === 'prompt'
    } catch { /* swallow · permission name unsupported */ }
  }
  out.push({ name: 'persist_perm_prompt', weight: 0, fired: perm_persist_prompt })

  // !!! 7. INFORMATIONAL · indexedDB.databases() returns empty. Persisted for forensic visibility - \\
  // !!!     but WEIGHT 0 — confirmed to fire equally for fresh normal users (origin-scoped, always - \\
  // !!!     empty on first visit). NOT a reliable incognito tell on Chrome 147+.                    - \\
  let idb_empty = false
  try {
    const idb = indexedDB as unknown as { databases?: () => Promise<{ name?: string }[]> }
    if (typeof idb.databases === 'function') {
      const dbs = await idb.databases()
      idb_empty = !dbs || dbs.length === 0
    }
  } catch { /* swallow */ }
  out.push({ name: 'idb_databases_empty', weight: 0, fired: idb_empty })

  // !!! 8. INFORMATIONAL (weight 0) · Notification.permission === 'default'. Almost EVERY first- !!! \\
  // !!!     time visitor to ANY new site shows 'default' (they haven't been prompted yet). Fires  !!! \\
  // !!!     equally for fresh normal users and incognito ones. Not a useful incognito tell.        !!! \\
  let notif_default = false
  if (typeof Notification !== 'undefined') {
    try { notif_default = Notification.permission === 'default' }
    catch { /* swallow */ }
  }
  out.push({ name: 'notif_perm_default', weight: 0, fired: notif_default })

  // !!! 9. STRONG · canvas noise / farbling. Catches Chromium 147+ incognito canvas-noising,      !!! \\
  // !!!     Brave farbling, Tor canvas randomization — none of which fire on a normal browser.    !!! \\
  // !!!     This is the most promising tell since Chrome's privacy team added Canvas Noise to     !!! \\
  // !!!     replace the FileSystem / quota leaks they patched.                                     !!! \\
  out.push({ name: 'canvas_noise_detected', weight: 0.30, fired: __detect_canvas_noise() })

  // !!! 10. STRONG · WebRTC mDNS host-candidate suppression. Spec-mandated in private browsing    !!! \\
  // !!!     (IETF draft-mmusic-mdns-ice-candidates §3.3.4). Structurally un-patchable since        !!! \\
  // !!!     reverting it would re-leak local IPs. Best surviving Chrome 147+ tell.                  !!! \\
  // !!!     Uses Google STUN to force srflx candidate emission so we can distinguish incognito    !!! \\
  // !!!     (srflx present, no host) from firewall (nothing at all) — only the former should fire.  !!! \\
  const __rtc = await __detect_webrtc_mdns_absence()
  out.push({ name: 'webrtc_mdns_absent', weight: 0.40, fired: __rtc.verdict })
  // - diagnostic-only signal · zero weight, just persists the host/mdns/srflx counts so we can see - \\
  // - in the DB what the probe actually observed. format: "rtc_diag:h{N}m{M}s{S}".                  - \\
  out.push({ name: `rtc_diag:${__rtc.diag}`, weight: 0, fired: true })

  // !!! 11. INFORMATIONAL · extension absence. Persisted for forensic visibility but WEIGHT 0     !!! \\
  // !!!     after live testing: ~30% of legitimate Chrome users have no detectable extensions      !!! \\
  // !!!     (clean profiles, casual users, mobile Chrome). Same signature as Chrome 147+           !!! \\
  // !!!     incognito where extensions are disabled by default. Blocking on this caused false      !!! \\
  // !!!     positives, so we keep the probe for DB forensics but stop it from gating /start.        !!! \\
  // !!!     Conclusion: Chrome 147+ incognito has NO client-side JS signal that reliably          !!! \\
  // !!!     differentiates it from a normal session. Defense pivots to server-side gates          !!! \\
  // !!!     (hw_hash variance, require_dc_oauth2, max_keys_per_day, block_vpn).                    !!! \\
  const __ext = await __detect_extension_presence()
  out.push({ name: 'no_extensions_detected', weight: 0, fired: !__ext.extensions_present })
  // - diagnostic · which extension(s) (if any) the probe actually found. - \\
  out.push({ name: `ext_diag:${__ext.diag}`, weight: 0, fired: true })

  // - userscript / link-bypass detector (izen.lol-style). WEIGHT 0 — observational only, does NOT     - \\
  // - touch the incognito score. rides private_mode.signals as `us_diag:` so it's persisted via       - \\
  // - slim_fingerprint with zero extra plumbing; the server lifts it (__fp_has_userscript) and        - \\
  // - logs / opt-in-blocks. SPOOFABLE → soft by design (see __detect_userscript docstring).           - \\
  const __us = __detect_userscript()
  out.push({ name: 'no_userscript_detected', weight: 0, fired: !__us.present })
  out.push({ name: `us_diag:${__us.diag}`, weight: 0, fired: true })

  return out

}

/**
 * @description compose the weighted private-mode score from raw signal observations.
 *   is_private = score >= 0.50. Any DETERMINISTIC signal (weight 1.00) firing alone clears the
 *   bar; weaker signals must combine. signals[] is the array of names that fired (for forensic
 *   logging + threshold tuning).
 * @returns {Promise<{ is_private: boolean; score: number; signals: string[] }>}
 */
async function __detect_private_mode(): Promise<{ is_private: boolean; score: number; signals: string[] }> {

  const defs    = await __collect_private_signals()
  const fired   = defs.filter(d => d.fired)
  const score   = fired.reduce((s, d) => s + d.weight, 0)
  // - clamp at 1.0 for stable downstream interpretation - \\
  const clamped = Math.min(1.0, Number(score.toFixed(3)))
  return {
    is_private: clamped >= __SIGNAL_THRESHOLD,
    score     : clamped,
    signals   : fired.map(d => d.name),
  }

}

// !!! HEADLESS DETECTION !!! \\

function __headless_signals(detected_fonts: string[]): { score: number; signals: string[] } {

  const signals: string[] = []
  let   score             = 0

  // - mobile / in-app webviews legitimately trip the desktop-Chrome heuristics below (they resolve   - \\
  // - few of the Win/Mac probe fonts, navigator.plugins is empty, window.chrome.runtime is absent),  - \\
  // - which false-flagged honest phone visitors as headless (few_fonts +3 + chrome_runtime_missing   - \\
  // - +2 = 5 = block). gate those SOFT signals to non-mobile UAs; the HARD tells (webdriver,         - \\
  // - HeadlessChrome / Phantom UA) still fire on every platform so real automation is unaffected.    - \\
  const __is_mobile = /Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(navigator.userAgent)

  // - navigator.webdriver === true (every automated browser) - \\
  if (navigator.webdriver) { signals.push('webdriver_flag'); score += 5 }

  // - UA contains HeadlessChrome - \\
  if (/HeadlessChrome/i.test(navigator.userAgent)) { signals.push('headless_chrome_ua'); score += 5 }
  if (/PhantomJS|SlimerJS/i.test(navigator.userAgent)) { signals.push('phantomjs_ua'); score += 5 }

  // - no fonts detected = likely headless (most VPS images strip system fonts). desktop-only: mobile - \\
  // - legitimately resolves few of the Win/Mac probe fonts.                                          - \\
  if (!__is_mobile && detected_fonts.length < 3) { signals.push('few_fonts'); score += 3 }

  // - no plugins on Chrome (Chrome headless has 0 plugins). desktop-only: mobile Chrome reports 0.   - \\
  if (!__is_mobile && /Chrome/i.test(navigator.userAgent) && navigator.plugins.length === 0) {
    signals.push('chrome_no_plugins'); score += 2
  }

  // - chrome.runtime missing on a Chrome UA = headless Chrome. desktop-only: mobile Chrome /          - \\
  // - in-app webviews frequently lack it.                                                             - \\
  const w_chrome = (window as unknown as { chrome?: { runtime?: unknown } }).chrome
  if (!__is_mobile && /Chrome/i.test(navigator.userAgent) && (!w_chrome || !w_chrome.runtime)) {
    signals.push('chrome_runtime_missing'); score += 2
  }

  // - languages array empty - \\
  if (!navigator.languages || navigator.languages.length === 0) { signals.push('no_languages'); score += 1 }

  return { score, signals }

}

// !!! LIES DETECTION !!! \\
// - common UA spoofing tells: navigator.platform doesn't match the OS hinted by userAgent.       - \\

function __detect_lies(): string[] {

  const lies: string[] = []
  const ua       = navigator.userAgent
  const platform = navigator.platform

  const ua_is_mac   = /Mac OS X|Macintosh/i.test(ua)
  const ua_is_win   = /Windows/i.test(ua)
  const ua_is_linux = /Linux/i.test(ua) && !/Android/i.test(ua)
  const ua_is_ios   = /iPhone|iPad|iPod/i.test(ua)
  const ua_is_android = /Android/i.test(ua)

  const plat_is_mac   = /Mac/.test(platform)
  const plat_is_win   = /Win/.test(platform)
  const plat_is_linux = /Linux/.test(platform) && !/Android/.test(platform)
  const plat_is_ios   = /iPhone|iPad|iPod/.test(platform)
  const plat_is_android = /Linux arm|Android/.test(platform)

  if (ua_is_mac     && !plat_is_mac)     lies.push('platform_ua_mismatch')
  else if (ua_is_win   && !plat_is_win)   lies.push('platform_ua_mismatch')
  else if (ua_is_linux && !plat_is_linux) lies.push('platform_ua_mismatch')
  else if (ua_is_ios   && !plat_is_ios)   lies.push('platform_ua_mismatch')
  else if (ua_is_android && !plat_is_android) lies.push('platform_ua_mismatch')

  return lies

}

// !!! CONFIDENCE !!! \\

function __compute_confidence(payload: Omit<fingerprint_payload, 'confidence' | 'visitorId' | 'hash' | 'generationTime'>): number {

  let score = 0.5  // - base - \\

  // - signals that increase confidence (stable, hard to spoof) - \\
  if (payload.webglVendor)              score += 0.1
  if (payload.fpjsComponents.audio)     score += 0.1
  if (payload.fpjsComponents.fonts.length >= 5) score += 0.1
  if (payload.deviceMemory != null)     score += 0.05
  if (payload.hardwareConcurrency > 0)  score += 0.05

  // - lies / headless reduce confidence - \\
  if (payload.lies.length > 0)          score -= 0.2
  if (payload.headless.score >= 5)      score -= 0.3
  else if (payload.headless.score >= 2) score -= 0.1
  if (payload.webdriver)                score -= 0.3

  return Math.max(0, Math.min(1, Number(score.toFixed(2))))

}

// !!! MAIN !!! \\

let __cached_payload: fingerprint_payload | null = null

export async function compute_fingerprint(): Promise<fingerprint_payload | null> {

  if (typeof window === 'undefined') return null
  if (__cached_payload) return __cached_payload

  const t_start = performance.now()

  try {
    // - canvas/webgl/fonts are sync, audio + private_mode are async. parallelize the async pair  - \\
    // - so the storage.estimate() + filesystem callback race doesn't add latency on top of audio. - \\
    const canvas_data = __canvas_paint()
    const webgl       = __webgl()
    const fonts       = __detect_fonts()
    const [audio, private_mode] = await Promise.all([
      __audio_fingerprint(),
      __detect_private_mode(),
    ])

    const headless = __headless_signals(fonts)
    const lies     = __detect_lies()

    const fpjsComponents = {
      screenResolution: `${screen.width}x${screen.height}`,
      colorDepth      : screen.colorDepth,
      touchSupport    : 'ontouchstart' in window || (navigator.maxTouchPoints ?? 0) > 0,
      fonts,
      audio,
      vendor          : navigator.vendor ?? '',
      vendorFlavors   : __vendor_flavors(),
    }

    // - hardware-stable hash · MUST only include signals that are IDENTICAL across incognito + normal - \\
    // - mode for the same physical device. Confirmed by live DB diagnostic: Chrome 147+ reduces       - \\
    // - `navigator.deviceMemory` (16 → null) and `navigator.languages` (["en-US","en","id"] → ["en-US"]) - \\
    // - in incognito, so those MUST NOT be in the hash or it differs across modes for the same device. - \\
    // - Also excluded: canvas + webgl (per-session salts), navigator.languages, deviceMemory.           - \\
    // - Kept: platform, hwConcurrency, screen, colorDepth, touch, fonts, audio, timezone.                - \\
    // - audio works because Chrome doesn't noise OfflineAudioContext output; fonts are origin-stable.    - \\
    const __hw_stable_json = JSON.stringify({
      platform           : navigator.platform ?? '',
      hardwareConcurrency: navigator.hardwareConcurrency ?? 0,
      screen             : fpjsComponents.screenResolution,
      colorDepth         : fpjsComponents.colorDepth,
      touch              : fpjsComponents.touchSupport,
      fonts              : fonts.join(','),
      audio              : audio ?? '',
      tz                 : (typeof Intl !== 'undefined' && Intl.DateTimeFormat().resolvedOptions().timeZone) || '',
      tz_offset          : new Date().getTimezoneOffset(),
    })
    const hw_hash = __sha256_hex(__hw_stable_json).slice(0, 32)

    const partial: Omit<fingerprint_payload, 'confidence' | 'visitorId' | 'hash' | 'generationTime'> = {
      headless,
      webdriver          : !!navigator.webdriver,
      lies,
      platform           : navigator.platform ?? '',
      hardwareConcurrency: navigator.hardwareConcurrency ?? 0,
      deviceMemory       : (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? null,
      languages          : Array.from(navigator.languages ?? [navigator.language ?? '']),
      pluginsLength      : navigator.plugins?.length ?? 0,
      canvasHash         : __sha256_hex(canvas_data).slice(0, 16),
      webglVendor        : webgl.vendor,
      webglRenderer      : webgl.renderer,
      timezone           : (typeof Intl !== 'undefined' && Intl.DateTimeFormat().resolvedOptions().timeZone) || '',
      timezoneOffset     : new Date().getTimezoneOffset(),
      fpjsComponents,
      private_mode,
      hw_hash,
    }

    const confidence = __compute_confidence(partial)

    // - visitorId = sha256 over the stable components. canvas + webgl + screen + fonts + audio - \\
    // - is enough to disambiguate visitors with the same UA/platform on the same network.       - \\
    const stable_json = JSON.stringify({
      canvas: canvas_data,
      webgl,
      audio,
      fonts,
      platform: partial.platform,
      screen  : fpjsComponents.screenResolution,
      tz      : partial.timezone,
      langs   : partial.languages.join(','),
    })
    const visitorId = __sha256_hex(stable_json)
    const hash      = visitorId.slice(0, 16)

    const generationTime = Number((performance.now() - t_start).toFixed(2))

    const payload: fingerprint_payload = {
      hash,
      visitorId,
      confidence,
      ...partial,
      generationTime,
    }

    __cached_payload = payload
    // - dev-only · the full payload exposes every detection tell (ext_diag / us_diag / lies / headless) - \\
    // - so an attacker reading the prod console gets our whole evasion map. tree-shaken out of prod.    - \\
    if (process.env.NODE_ENV !== 'production') console.log('[fingerprint] payload', payload)
    return payload
  } catch (e) {
    console.error('[fingerprint] compute failed', e)
    return null
  }

}

// !!! BACKWARD-COMPAT SHIM !!! \\
// - the existing on_start / incognito-modal call paths previously destructured `{ visitor_id,    - \\
// - is_incognito }`. preserve that shape via a thin wrapper that pulls from the full payload.    - \\

export interface fingerprint_legacy_result {
  visitor_id  : string
  is_incognito: boolean
}

export async function compute_fingerprint_legacy(): Promise<fingerprint_legacy_result | null> {

  const fp = await compute_fingerprint()
  if (!fp) return null
  // - is_incognito = (real private mode · navigator.storage.estimate based) OR (automation tells) - \\
  // - keeps the legacy shape so existing callers don't break; private_mode is the new strong tell. - \\
  const is_incognito =
    fp.private_mode.is_private ||
    fp.webdriver ||
    fp.headless.score >= 4 ||
    fp.fpjsComponents.fonts.length === 0
  return { visitor_id: fp.visitorId.slice(0, 32), is_incognito }

}
