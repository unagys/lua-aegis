import { NextRequest, NextResponse } from 'next/server'
import * as os                       from 'node:os'
import { readFileSync }              from 'node:fs'
import { accept_either_auth }        from '@core/security/accept_either_auth'
import { account_by_id, account_owner_by_api_key } from '@core/database/dal/accounts'
import { redis_memory_stats }        from '@core/cache/redis_stats'
import { ws_count }                  from '@core/realtime/ws_registry'
import {
  current_rps,
  read_rps_series,
  read_history,
  read_console,
  read_http,
}                                    from '@core/observability/runtime_stats'
import * as models                   from '@/models'
import { env }                       from '@/lib/env'
import { __OPERATOR_DISCORD_ID }      from '@/lib/constants'

// - operator-only System tab REST. live runtime snapshot (RAM/CPU/RPS/connections/uptime),  - \\
// - per-node reachability ping, Redis + DB status, recent console + metric history. dipakai  - \\
// - buat initial-load + poll fallback; live update yang cepet (metrics + console) lewat WS    - \\
// - /ws/system. semua sumber best-effort — gak ada satupun yang boleh nge-throw ke operator.  - \\

// - metrik live tiap node regional (dari /node-metrics — writer OS+nginx-stub di node). - \\
interface node_metrics {
  region      : string
  loadavg     : number[]
  cores       : number
  mem_total_mb: number
  mem_used_mb : number
  mem_pct     : number
  cpu_pct      : number
  rps          : number
  conns_active : number
  uptime_s     : number
  loader_avg_ms: number   // - avg $request_time nyajiin loader (466KB) ke CF, window 100 req - \\
  loader_samples: number
  auth         ?: {       // - avg waktu node proxy tiap endpoint auth ke SG (node→SG→balik), window 400 req - \\
    init_ms : number; init_n : number
    start_ms: number; start_n: number
    pl_ms   : number; pl_n   : number
    hb_ms   : number; hb_n   : number
  }
}

// - status satu node auth. `ok` = HTTP 2xx dari /system/health, `isdown` = flag SYSTEM_DOWN. - \\
// - `region` di-derive dari hostname; `metrics` ada utk node relay (us/eu), null utk origin (SG). - \\
interface node_status {
  url       : string
  region    : string
  ok        : boolean
  latency_ms: number
  isdown    : boolean
  message   : string
  metrics  ?: node_metrics | null
}

// - label region dari hostname node: sg→Singapore, us→US East, eu→Europe. - \\
function __node_region(url: string): string {

  const __m = url.match(/^https?:\/\/([a-z]+)\d/i)
  const __t = __m ? __m[1].toLowerCase() : ''
  return __t === 'sg' ? 'Singapore' : __t === 'us' ? 'US East' : __t === 'eu' ? 'Europe' : (__t.toUpperCase() || 'Origin')

}

/**
 * @description fetch /node-metrics satu node (origin-IP-gated di nginx node). best-effort, null kalau
 *   gagal / non-relay (origin SG balas 404). timeout pendek biar gak nge-hang stats.
 * @param {string} base - base url node
 * @returns {Promise<node_metrics | null>}
 */
async function __fetch_node_metrics(base: string): Promise<node_metrics | null> {

  try {
    // - node di belakang CF orange → /node-metrics di-gate token header (IP-allow gak jalan krn source=CF IP). - \\
    const __res = await fetch(`${base.replace(/\/+$/, '')}/node-metrics`, {
      signal : AbortSignal.timeout(2500),
      cache  : 'no-store',
      headers: { 'X-Metrics-Token': process.env.EDGE_METRICS_TOKEN ?? '' },
    })
    if (!__res.ok) return null
    const __j = await __res.json().catch(() => null) as node_metrics | null
    return __j && typeof __j.cpu_pct === 'number' ? __j : null
  } catch {
    return null
  }

}

interface system_live {
  rss_mb      : number
  heap_mb     : number
  ext_mb      : number
  cpu_pct     : number
  sys_cpu_pct : number
  rps         : number
  ws_conns    : number
  uptime_s    : number
  pid         : number
  node_version: string
  cores       : number
  loadavg     : number[]                          // - [1m, 5m, 15m]; 0 di non-unix - \\
  sys_total_mb: number
  sys_free_mb : number
}

/**
 * @description RAM yang BENERAN bisa dipakai app. di Linux baca MemAvailable dari /proc/meminfo
 *   (free + page-cache reclaimable) — os.freemem() cuma MemFree yang sering ~0 karena kernel
 *   pakai sisanya buat cache → bikin "used" keliatan 99% padahal lega. fallback os.freemem().
 * @returns {number} available memory in bytes
 */
function __mem_available_bytes(): number {

  try {
    const __txt = readFileSync('/proc/meminfo', 'utf8')
    const __m   = /^MemAvailable:\s+(\d+)\s*kB/m.exec(__txt)
    if (__m) return parseInt(__m[1], 10) * 1024
  } catch { /* non-Linux / no procfs → fallback ke os.freemem() */ }
  return os.freemem()

}

/**
 * @description ping satu node auth (`/system/health`) dengan timeout, ukur latency. gak pernah
 *   throw — error / timeout dipetakan ke status ok:false.
 * @param {string} base - base URL node (mis. https://api.luaegis.net)
 * @returns {Promise<node_status>}
 */
async function __ping_node(base: string): Promise<node_status> {

  const __url = `${base.replace(/\/+$/, '')}/system/health`
  const __t0  = Date.now()
  // - health ping + node-metrics fetch barengan (best-effort). region selalu di-derive dari hostname. - \\
  const [__health, __metrics] = await Promise.all([
    (async () => {
      try {
        const __res = await fetch(__url, { signal: AbortSignal.timeout(2500), cache: 'no-store' })
        const __j   = await __res.json().catch(() => null) as { isdown?: unknown; message?: unknown } | null
        return { ok: __res.ok, latency_ms: Date.now() - __t0, isdown: __j?.isdown === true, message: typeof __j?.message === 'string' ? __j.message : '' }
      } catch (e) {
        return { ok: false, latency_ms: Date.now() - __t0, isdown: true, message: (e as Error)?.name === 'TimeoutError' ? 'timeout' : 'unreachable' }
      }
    })(),
    __fetch_node_metrics(base),
  ])
  return { url: base, region: __node_region(base), ...__health, metrics: __metrics }

}

// - mask an api key for display: first 4 + bullets + last 4. owner (discord id) is resolved - \\
// - separately via account_by_api_key; the raw key never leaves the server.                  - \\
function __mask_key(k: string): string {

  return k.length <= 10 ? '••••' : `${k.slice(0, 4)}••••${k.slice(-4)}`

}

/**
 * @description GET /api/v3/system/stats — operator-only (single discord_id). returns the full
 *   runtime picture: { live, history, rps_series, console, nodes, redis, db }. all newest-last
 *   for series; live-pushed metrics+console come over WS /ws/system, this is the load + fallback.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function handle_system_stats(req: NextRequest): Promise<NextResponse> {

  const gate = await accept_either_auth(req, 'system_stats')
  if (!gate.ok) return gate.response
  const { account_id, hdrs } = gate

  // - operator gate. account_by_id-nya di-timing → dipakai jadi sinyal kesehatan DB sekalian   - \\
  // - (kalau row ke-resolve, Postgres reachable) tanpa query tambahan.                          - \\
  const __t_db   = Date.now()
  const account  = await account_by_id(account_id).catch(() => null)
  const __db_ms  = Date.now() - __t_db
  if (!account || account.discord_id !== __OPERATOR_DISCORD_ID) {
    return NextResponse.json(models.err_response('Forbidden', 'FORBIDDEN'), { status: 403, headers: hdrs })
  }

  // - Redis snapshot, per-node ping, dan resolve owner top-api-keys itu independen — jalanin barengan - \\
  // - biar latency-nya jadi max(ketiganya), bukan jumlah. masing-masing best-effort, gak throw.        - \\
  const __http_raw = read_http()
  const [__redis_status, __nodes, __api_keys] = await Promise.all([
    redis_memory_stats(),
    Promise.all(env.auth_nodes.map(__ping_node)),
    Promise.all(__http_raw.top_keys_raw.map(async __k => {
      const __owner = await account_owner_by_api_key(__k.key).catch(() => null)
      return { key: __mask_key(__k.key), owner: __owner, count: __k.count }
    })),
  ])

  // - live snapshot diitung fresh di sini (jalan walau custom-server/sampler gak aktif). cpu_pct - \\
  // - ngambil dari sample history terakhir (cuma sampler yang ngitung delta CPU dengan benar).    - \\
  const __mem  = process.memoryUsage()
  const __hist = read_history()
  const __last = __hist.length > 0 ? __hist[__hist.length - 1] : null
  const __mb   = (n: number): number => Math.round((n / 1024 / 1024) * 10) / 10

  const __live: system_live = {
    rss_mb      : __mb(__mem.rss),
    heap_mb     : __mb(__mem.heapUsed),
    ext_mb      : __mb(__mem.external + __mem.arrayBuffers),
    cpu_pct     : __last?.cpu_pct ?? 0,
    sys_cpu_pct : __last?.sys_cpu_pct ?? 0,
    rps         : current_rps(),
    ws_conns    : ws_count(),
    uptime_s    : Math.floor(process.uptime()),
    pid         : process.pid,
    node_version: process.version,
    cores       : os.cpus().length,
    loadavg     : os.loadavg(),
    sys_total_mb: __mb(os.totalmem()),
    sys_free_mb : __mb(__mem_available_bytes()),
  }

  // - request analytics: top api keys already resolved → owner (discord id) + mask above. the raw - \\
  // - token never leaves the server (only the masked form + owner id).                            - \\
  const __requests = {
    total       : __http_raw.total,
    errors      : __http_raw.errors,
    since       : __http_raw.since,
    top_paths   : __http_raw.top_paths,
    statuses    : __http_raw.statuses,
    regions     : __http_raw.regions,
    methods     : __http_raw.methods,
    top_uas     : __http_raw.top_uas,
    top_api_keys: __api_keys,
  }

  return NextResponse.json(
    models.ok_response({
      live      : __live,
      history   : __hist,
      rps_series: read_rps_series(60),
      console   : read_console(500),
      nodes     : __nodes,
      redis     : __redis_status,
      db        : { ok: true, latency_ms: __db_ms },
      requests  : __requests,
    }),
    { status: 200, headers: hdrs },
  )

}
