// - maps a live region_view (sync/system Nodes) into the droplet-vm widget view-model: spec   - \\
// - chips, status, metric trio + the collapsible-section data. pure helpers — no react, no IO. - \\
// - the widget is a faithful re-skin of Talha Kaya's "Droplet VM" concept, wired to real nodes. - \\

import type { region_view } from '../page'

// - metric accent colors (echo the reference: green cpu / violet ram / amber net). - \\
export const __VM_GREEN  = '#34d399'
export const __VM_VIOLET = '#a78bfa'
export const __VM_AMBER  = '#f59e0b'

export type vm_status = 'connecting' | 'active' | 'paused' | 'offline'
export type vm_icon   = 'cpu' | 'ram' | 'load' | 'net'
export type metric_key = 'cpu' | 'ram' | 'net'

export interface vm_spec    { main: string; unit: string; caption: string; icon: vm_icon }
export interface vm_metric  { key: metric_key; label: string; color: string; value: number; text: string }
export interface vm_proc    { id: string; name: string; pct: string; meta: string }
export interface vm_volume  { name: string; mount: string; used: number; total: number; pct: number; color: string }
export interface vm_kv      { label: string; value: string; tone?: 'ok' | 'bad' | 'muted' }

/**
 * @description format megabytes into "X.X GB" (>= 1 GiB) or "X MB". drops the decimal past 10 GB.
 * @param {number} mb
 * @returns {string}
 */
export function fmt_gb(mb: number): string {

  if (!Number.isFinite(mb)) return '—'
  return mb >= 1024 ? `${(mb / 1024).toFixed(mb >= 10_240 ? 0 : 1)} GB` : `${Math.round(mb)} MB`

}

/**
 * @description compact uptime — "3d 4h" / "12m 30s" / "45s". negative / NaN → "—".
 * @param {number} s
 * @returns {string}
 */
export function fmt_uptime_short(s: number): string {

  if (!Number.isFinite(s) || s < 0) return '—'
  const __d = Math.floor(s / 86_400)
  const __h = Math.floor((s % 86_400) / 3600)
  const __m = Math.floor((s % 3600) / 60)
  if (__d > 0) return `${__d}d ${__h}h`
  if (__h > 0) return `${__h}h ${__m}m`
  if (__m > 0) return `${__m}m ${Math.floor(s % 60)}s`
  return `${Math.floor(s)}s`

}

/**
 * @description short region code for the terminal bar — host first segment, else slug of the name.
 * @param {region_view} r
 * @returns {string}
 */
export function region_code(r: region_view): string {

  const __seg = r.host.split('.')[0]
  if (__seg && __seg !== 'origin') return __seg
  return r.name.toLowerCase().replace(/[^a-z]/g, '').slice(0, 3) || 'edge'

}

/**
 * @description ssh-style host label for the terminal line, e.g. "root@fra1.luaegis.net".
 * @param {region_view} r
 * @returns {string}
 */
export function vm_host(r: region_view): string {

  return r.host === 'origin' ? `root@${region_code(r)}` : `root@${r.host}`

}

/**
 * @description the four capacity/throughput chips under the header. all values are real node data.
 * @param {region_view} r
 * @returns {vm_spec[]}
 */
export function vm_specs(r: region_view): vm_spec[] {

  const __mem = fmt_gb(r.mem_total).split(' ')

  return [
    { main: String(r.cores || '—'),             unit: 'vCPU', caption: 'CPU',  icon: 'cpu'  },
    { main: __mem[0],                            unit: __mem[1] ?? 'GB', caption: 'RAM',  icon: 'ram'  },
    { main: (r.loadavg[0] ?? 0).toFixed(2),      unit: 'avg',  caption: 'Load', icon: 'load' },
    { main: String(r.rps),                       unit: 'r/s',  caption: 'Net',  icon: 'net'  },
  ]

}

/**
 * @description the live-metric trio (cpu / ram / net) with current value + display text.
 * @param {region_view} r
 * @returns {vm_metric[]}
 */
export function vm_metrics(r: region_view): vm_metric[] {

  const __mem_pct = r.mem_total > 0 ? Math.round((r.mem_used / r.mem_total) * 100) : 0

  return [
    { key: 'cpu', label: 'CPU', color: __VM_GREEN,  value: r.cpu,      text: `${r.cpu}%`       },
    { key: 'ram', label: 'RAM', color: __VM_VIOLET, value: __mem_pct,  text: fmt_gb(r.mem_used) },
    { key: 'net', label: 'Net', color: __VM_AMBER,  value: r.rps,      text: `${r.rps} r/s`    },
  ]

}

/**
 * @description "Processes" rows — the loader auth pipeline stages (Init/Start/Preload/Heartbeat).
 * @param {region_view} r
 * @returns {vm_proc[]}
 */
export function vm_processes(r: region_view): vm_proc[] {

  if (!r.auth) return []
  return r.auth.map(a => ({
    id  : a.n > 0 ? String(a.n) : '—',
    name: a.label,
    pct : a.n > 0 ? `${a.ms} ms` : '—',
    meta: a.n > 0 ? `${a.n} req` : 'idle',
  }))

}

/**
 * @description "Storage & volumes" — the node's system memory rendered as a usage volume.
 * @param {region_view} r
 * @returns {vm_volume[]}
 */
export function vm_volumes(r: region_view): vm_volume[] {

  const __pct = r.mem_total > 0 ? Math.round((r.mem_used / r.mem_total) * 100) : 0

  return [
    {
      name : '/system',
      mount: 'memory',
      used : r.mem_used,
      total: r.mem_total,
      pct  : __pct,
      color: __pct >= 85 ? '#f87171' : __pct >= 60 ? '#fbbf24' : __VM_GREEN,
    },
  ]

}

/**
 * @description "Network & firewall" rows — round-trip, connections, throughput, loader serve.
 * @param {region_view} r
 * @returns {vm_kv[]}
 */
export function vm_network(r: region_view): vm_kv[] {

  return [
    { label: 'Round-trip',     value: r.latency !== null ? `${r.latency} ms` : '—' },
    { label: 'Connections',    value: `${r.conns} ${r.conns_lbl}` },
    { label: 'Requests / sec', value: String(r.rps) },
    { label: 'Loader serve',   value: r.loader_ms !== null ? `${r.loader_ms} ms · ${r.loader_n} req` : '— · via CF/origin' },
  ]

}

/**
 * @description "Uptime & health" rows — uptime, reachability, region edge, status detail.
 * @param {region_view} r
 * @returns {vm_kv[]}
 */
export function vm_health(r: region_view): vm_kv[] {

  const __rows: vm_kv[] = [
    { label: 'Uptime', value: fmt_uptime_short(r.uptime) },
    { label: 'Status', value: r.online ? 'Healthy' : 'Unreachable', tone: r.online ? 'ok' : 'bad' },
    { label: 'Region', value: region_code(r) },
  ]
  if (r.reason && r.reason !== 'API is up.') __rows.push({ label: 'Detail', value: r.reason })
  return __rows

}
