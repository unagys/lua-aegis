// - runtime stat rings buat operator System tab. di-stash di globalThis (pola yang   - \\
// - sama persis kayak core/realtime/ws_registry.ts): server.ts NULIS (RPS counter,    - \\
// - console patch, metric sampler) sementara route handler /api/v3/system/stats MBACA  - \\
// - — dua bundle Next terpisah tapi 1 proses Node, jadi globalThis satu-satunya cara   - \\
// - share instance yang sama. semua in-memory + capped; ilang pas restart (oke buat    - \\
// - live-debugging, bukan storage durable).                                            - \\

import { format } from 'node:util'
import * as os    from 'node:os'

// - satu baris console yang ke-capture. text udah di-format (util.format) + di-cap. - \\
export interface console_line {
  ts   : number
  level: 'log' | 'warn' | 'error'
  text : string
}

// - satu sample metric, diambil sampler ~2s sekali. *_mb = mebibyte, cpu_pct = persen  - \\
// - CPU proses sejak sample sebelumnya (bisa >100% di multi-core, kayak pm2), rps =     - \\
// - request/detik saat sample diambil, ws_conns = jumlah WS loader live.                - \\
export interface metric_sample {
  ts         : number
  rss_mb     : number
  heap_mb    : number
  ext_mb     : number
  cpu_pct    : number
  sys_cpu_pct: number
  rps        : number
  ws_conns   : number
}

// - request analytics agg buat tab "Requests" di System. cumulative sejak boot (since). path  - \\
// - di-normalize (id/uuid/hex/key → :id) biar cardinality gak meledak. regions nyimpen Set IP - \\
// - hash per negara = approx "active users in region"; cuma .size-nya yang di-expose ke client. - \\
interface http_path_stat   { count: number; err: number; ms_sum: number }
interface http_region_stat { reqs: number; users: Set<string> }

interface http_agg {
  paths   : Map<string, http_path_stat>
  statuses: Map<number, number>
  regions : Map<string, http_region_stat>
  methods : Map<string, number>
  uas     : Map<string, number>
  keys    : Map<string, number>
  total   : number
  errors  : number
  since   : number
}

interface __runtime_state {
  rps          : Map<number, number>              // - unix-second → jumlah request - \\
  console      : console_line[]
  history      : metric_sample[]
  last_cpu     : { usage: NodeJS.CpuUsage; at: number } | null
  last_sys_cpu : { idle: number; total: number } | null
  http         : http_agg
}

const __CONSOLE_CAP = 2000                         // - baris console disimpen (rolling) - \\
const __HISTORY_CAP = 120                          // - ~4 menit @ 2s sample             - \\
const __RPS_KEEP_S  = 90                           // - detik bucket RPS disimpen        - \\
const __TEXT_MAX    = 2000                         // - potong baris console kepanjangan - \\

declare global {
  // eslint-disable-next-line no-var
  var __aegis_runtime_stats: __runtime_state | undefined
}

function __state(): __runtime_state {

  if (!globalThis.__aegis_runtime_stats) {
    globalThis.__aegis_runtime_stats = { rps: new Map(), console: [], history: [], last_cpu: null, last_sys_cpu: null, http: __empty_http() }
  }
  return globalThis.__aegis_runtime_stats

}

/**
 * @description catat satu request masuk ke bucket detik berjalan + prune bucket lama. dipanggil
 *   di chokepoint createServer (server.ts) tiap request HTTP. super murah (Map bump).
 * @returns {void}
 */
export function record_request(): void {

  const __s  = Math.floor(Date.now() / 1000)
  const __st = __state()
  __st.rps.set(__s, (__st.rps.get(__s) ?? 0) + 1)

  // - prune bucket lebih tua dari window biar Map gak numpuk seiring uptime. - \\
  const __cutoff = __s - __RPS_KEEP_S
  for (const __k of __st.rps.keys()) {
    if (__k < __cutoff) __st.rps.delete(__k)
  }

}

/**
 * @description RPS sekarang = rata-rata request pada 3 detik penuh terakhir (smoothing biar
 *   gak loncat-loncat). detik berjalan sengaja gak dihitung (masih parsial).
 * @returns {number}
 */
export function current_rps(): number {

  const __now_s = Math.floor(Date.now() / 1000)
  const __rps   = __state().rps
  let   __sum   = 0
  for (let __i = 1; __i <= 3; __i++) __sum += __rps.get(__now_s - __i) ?? 0
  return Math.round(__sum / 3)

}

/**
 * @description deret RPS per-detik buat sparkline, `secs` detik ke belakang. detik kosong
 *   diisi 0. urutan lama→baru.
 * @param {number} secs
 * @returns {number[]}
 */
export function read_rps_series(secs: number): number[] {

  const __now_s = Math.floor(Date.now() / 1000)
  const __rps   = __state().rps
  const __out: number[] = []
  for (let __i = secs; __i >= 1; __i--) __out.push(__rps.get(__now_s - __i) ?? 0)
  return __out

}

/**
 * @description push satu baris console ke ring (capped). dipanggil dari console patch di
 *   server.ts. JANGAN panggil console.* di dalam sini (anti-rekursi). args di-format pakai
 *   util.format biar persis kayak yang ke-print ke stdout.
 * @param {'log' | 'warn' | 'error'} level
 * @param {unknown[]} args
 * @returns {console_line} baris yang baru dipush (biar caller bisa langsung broadcast ke WS)
 */
export function push_console(level: console_line['level'], args: unknown[]): console_line {

  let __text = ''
  try { __text = format(...args) } catch { __text = String(args?.[0] ?? '') }
  if (__text.length > __TEXT_MAX) __text = __text.slice(0, __TEXT_MAX) + '…'

  const __line: console_line = { ts: Date.now(), level, text: __text }
  const __c = __state().console
  __c.push(__line)
  if (__c.length > __CONSOLE_CAP) __c.splice(0, __c.length - __CONSOLE_CAP)
  return __line

}

/**
 * @description baca N baris console terakhir (lama→baru). buat REST initial-load + fallback.
 * @param {number} [limit]
 * @returns {console_line[]}
 */
export function read_console(limit: number = __CONSOLE_CAP): console_line[] {

  const __c = __state().console
  return limit >= __c.length ? __c.slice() : __c.slice(__c.length - limit)

}

/**
 * @description jumlahin idle + total CPU time semua core (os.cpus()) — buat ngitung utilisasi
 *   CPU SISTEM (seluruh box) sebagai delta antar-sample. beda dari cpu_pct yang cuma proses ini.
 * @returns {{ idle: number; total: number }}
 */
function __sys_cpu_times(): { idle: number; total: number } {

  let __idle  = 0
  let __total = 0
  for (const __c of os.cpus()) {
    __idle  += __c.times.idle
    __total += __c.times.user + __c.times.nice + __c.times.sys + __c.times.idle + __c.times.irq
  }
  return { idle: __idle, total: __total }

}

/**
 * @description ambil sample metric SEKARANG, simpen ke history ring, update baseline CPU.
 *   HANYA sampler di server.ts yang manggil (dia yang pegang state delta CPU — kalau dipanggil
 *   dari tempat lain delta-nya kacau). ws_conns dioper dari caller (ws_registry.ws_count())
 *   biar modul ini gak depend balik ke registry.
 * @param {number} ws_conns
 * @returns {metric_sample}
 */
export function push_sample(ws_conns: number): metric_sample {

  const __mem = process.memoryUsage()
  const __now = Date.now()
  const __st  = __state()

  // - CPU%: delta cpuUsage (microdetik) dibagi elapsed wall-clock (microdetik). sample - \\
  // - pertama gak punya baseline → 0. clamp bawah 0 (delta negatif gak mungkin tp aman). - \\
  const __cpu_now = process.cpuUsage()
  let   __cpu_pct = 0
  if (__st.last_cpu) {
    const __elapsed_us = (__now - __st.last_cpu.at) * 1000
    const __used_us    = (__cpu_now.user - __st.last_cpu.usage.user) + (__cpu_now.system - __st.last_cpu.usage.system)
    if (__elapsed_us > 0) __cpu_pct = Math.max(0, Math.round((__used_us / __elapsed_us) * 100))
  }
  __st.last_cpu = { usage: __cpu_now, at: __now }

  // - CPU% SISTEM (seluruh box, semua core) dari delta idle/total os.cpus(); beda dari __cpu_pct - \\
  // - yang cuma proses Node ini. 0-100, current. sample pertama gak punya baseline → 0.          - \\
  const __sys_now = __sys_cpu_times()
  let   __sys_cpu_pct = 0
  if (__st.last_sys_cpu) {
    const __idle_d  = __sys_now.idle  - __st.last_sys_cpu.idle
    const __total_d = __sys_now.total - __st.last_sys_cpu.total
    if (__total_d > 0) __sys_cpu_pct = Math.max(0, Math.min(100, Math.round((1 - __idle_d / __total_d) * 100)))
  }
  __st.last_sys_cpu = __sys_now

  const __mb = (n: number): number => Math.round((n / 1024 / 1024) * 10) / 10

  const __sample: metric_sample = {
    ts         : __now,
    rss_mb     : __mb(__mem.rss),
    heap_mb    : __mb(__mem.heapUsed),
    ext_mb     : __mb(__mem.external + __mem.arrayBuffers),
    cpu_pct    : __cpu_pct,
    sys_cpu_pct: __sys_cpu_pct,
    rps        : current_rps(),
    ws_conns,
  }

  __st.history.push(__sample)
  if (__st.history.length > __HISTORY_CAP) __st.history.splice(0, __st.history.length - __HISTORY_CAP)
  return __sample

}

/**
 * @description baca seluruh history sample (lama→baru) buat sparkline/chart.
 * @returns {metric_sample[]}
 */
export function read_history(): metric_sample[] {

  return __state().history.slice()

}

// !!! REQUEST ANALYTICS (tab "Requests") !!! \\

export interface http_top_path    { path: string; count: number; err: number; avg_ms: number }
export interface http_status_stat { code: number; count: number }
export interface http_region_count{ region: string; count: number; reqs: number }
export interface http_method_stat { method: string; count: number }
export interface http_ua_stat     { ua: string; count: number }
export interface http_key_raw     { key: string; count: number }
export interface http_snapshot {
  total       : number
  errors      : number
  since        : number
  top_paths   : http_top_path[]
  statuses    : http_status_stat[]
  regions     : http_region_count[]
  methods     : http_method_stat[]
  top_uas     : http_ua_stat[]
  top_keys_raw: http_key_raw[]
}

const __HTTP_PATH_CAP      = 500                   // - distinct normalized paths kept (evict smallest) - \\
const __HTTP_REGION_IP_CAP = 5000                  // - max unique-IP hashes kept per region (bound mem) - \\
const __HTTP_UA_CAP        = 300                   // - distinct user-agents kept                        - \\
const __HTTP_KEY_CAP       = 200                   // - distinct api keys kept                           - \\

// - evict the lowest-count entry from a string→number map when it's at cap (bound memory). - \\
function __evict_min(m: Map<string, number>): void {

  let __k: string | null = null
  let __c = Infinity
  for (const [__kk, __vv] of m) { if (__vv < __c) { __c = __vv; __k = __kk } }
  if (__k) m.delete(__k)

}

function __empty_http(): http_agg {

  return { paths: new Map(), statuses: new Map(), regions: new Map(), methods: new Map(), uas: new Map(), keys: new Map(), total: 0, errors: 0, since: Date.now() }

}

// - cheap djb2 string hash → short base36. ONLY for IP-uniqueness counting (never stored raw, - \\
// - never displayed); collisions are negligible at this scale.                                  - \\
function __ip_hash(ip: string): string {

  let __h = 5381
  for (let __i = 0; __i < ip.length; __i++) __h = ((__h << 5) + __h + ip.charCodeAt(__i)) | 0
  return (__h >>> 0).toString(36)

}

// - normalize a request path so ids don't explode cardinality: uuid / long-hex / snowflake /  - \\
// - long key segments → :id ; loader file ids → :id.lua ; _next assets collapsed.              - \\
function __norm_path(raw: string): string {

  const __p = raw.split('?')[0] || '/'
  if (__p.startsWith('/_next/static')) return '/_next/static/*'
  if (__p.startsWith('/_next'))        return '/_next/*'

  const __segs = __p.split('/').map(__seg => {
    if (!__seg) return __seg
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(__seg)) return ':id'
    if (/^[0-9a-f]{16,}$/i.test(__seg))                    return ':id'
    if (/^\d{7,}$/.test(__seg))                            return ':id'
    if (/\.lua$/.test(__seg) && /^[0-9a-f][0-9a-f-]{7,}\.lua$/i.test(__seg)) return ':id.lua'
    if (/^[A-Za-z0-9_-]{20,}$/.test(__seg))                return ':id'
    return __seg
  })

  const __out = __segs.join('/')
  return (__out.length > 120 ? __out.slice(0, 120) : __out) || '/'

}

/**
 * @description record one finished HTTP response into the analytics agg. called from server.ts on
 *   res 'finish'. fire-and-forget, never throws — analytics must never affect a response.
 * @param {string} method
 * @param {string} path - raw req.url
 * @param {number} status - res.statusCode
 * @param {string} country - 2-letter cf-ipcountry (or '' / 'XX')
 * @param {string} ip - client ip (hashed here for unique-user counting; never stored raw)
 * @param {number} ms - request duration
 * @returns {void}
 */
export function record_http(method: string, path: string, status: number, country: string, ip: string, ms: number, ua: string, api_key: string): void {

  const __h     = __state().http
  const __is_err = status >= 400
  __h.total++
  if (__is_err) __h.errors++

  const __p = __norm_path(path)
  let   __ps = __h.paths.get(__p)
  if (!__ps) {
    if (__h.paths.size >= __HTTP_PATH_CAP) {
      let __min_k: string | null = null
      let __min_c = Infinity
      for (const [__k, __v] of __h.paths) { if (__v.count < __min_c) { __min_c = __v.count; __min_k = __k } }
      if (__min_k) __h.paths.delete(__min_k)
    }
    __ps = { count: 0, err: 0, ms_sum: 0 }
    __h.paths.set(__p, __ps)
  }
  __ps.count++
  if (__is_err) __ps.err++
  __ps.ms_sum += Math.max(0, ms)

  __h.statuses.set(status, (__h.statuses.get(status) ?? 0) + 1)

  const __m = (method || 'GET').toUpperCase()
  __h.methods.set(__m, (__h.methods.get(__m) ?? 0) + 1)

  const __cc = (country || '').toUpperCase()
  if (__cc.length === 2 && __cc !== 'XX') {
    let __rs = __h.regions.get(__cc)
    if (!__rs) { __rs = { reqs: 0, users: new Set() }; __h.regions.set(__cc, __rs) }
    __rs.reqs++
    if (ip && __rs.users.size < __HTTP_REGION_IP_CAP) __rs.users.add(__ip_hash(ip))
  }

  if (ua) {
    const __u = ua.length > 180 ? ua.slice(0, 180) : ua
    if (!__h.uas.has(__u) && __h.uas.size >= __HTTP_UA_CAP) __evict_min(__h.uas)
    __h.uas.set(__u, (__h.uas.get(__u) ?? 0) + 1)
  }

  if (api_key) {
    if (!__h.keys.has(api_key) && __h.keys.size >= __HTTP_KEY_CAP) __evict_min(__h.keys)
    __h.keys.set(api_key, (__h.keys.get(api_key) ?? 0) + 1)
  }

}

/**
 * @description serializable snapshot of the request analytics: totals, top paths (avg latency +
 *   error count), status-code counts, per-region unique users + requests, method mix.
 * @returns {http_snapshot}
 */
export function read_http(): http_snapshot {

  const __h = __state().http

  const __top_paths = [...__h.paths.entries()]
    .map(([path, s]) => ({ path, count: s.count, err: s.err, avg_ms: s.count > 0 ? Math.round(s.ms_sum / s.count) : 0 }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 40)

  const __statuses = [...__h.statuses.entries()]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count)

  const __regions = [...__h.regions.entries()]
    .map(([region, s]) => ({ region, count: s.users.size, reqs: s.reqs }))
    .sort((a, b) => b.reqs - a.reqs)
    .slice(0, 60)

  const __methods = [...__h.methods.entries()]
    .map(([method, count]) => ({ method, count }))
    .sort((a, b) => b.count - a.count)

  const __top_uas = [...__h.uas.entries()]
    .map(([ua, count]) => ({ ua, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 15)

  const __top_keys_raw = [...__h.keys.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 12)

  return {
    total: __h.total, errors: __h.errors, since: __h.since,
    top_paths: __top_paths, statuses: __statuses, regions: __regions, methods: __methods,
    top_uas: __top_uas, top_keys_raw: __top_keys_raw,
  }

}
