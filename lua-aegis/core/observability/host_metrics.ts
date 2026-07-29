import { promises as fs, statfsSync } from 'node:fs'
import * as os                        from 'node:os'

// - vps and host metrics for the daily report. everything here is read straight from the linux procfs, - \\
// - so no agent, no exec and no extra dependency is involved. the collector samples twice across a     - \\
// - short window because /proc/stat, /proc/net/dev and /proc/<pid>/stat are cumulative counters: a      - \\
// - single read tells you the total since boot, never the rate right now.                              - \\
// - on a machine without /proc (a macos dev box) every probe degrades to whatever node's os module can  - \\
// - answer and `available` is false, so the renderer can say so instead of printing zeros.              - \\

const __proc        = '/proc'
const __sample_ms   = 260
const __top_n       = 12
// - kernel jiffies per second. configurable at build time but 100 on every mainstream distro, and the  - \\
// - userspace way to read it (getconf CLK_TCK) needs a subprocess we do not want in a cron path.        - \\
const __clk_tck     = 100
const __page_bytes  = 4096
// - pseudo filesystems. counting them as disks reports a dozen full, zero byte mounts.                 - \\
const __fake_fs     = new Set([
  'proc', 'sysfs', 'devtmpfs', 'devpts', 'tmpfs', 'securityfs', 'cgroup', 'cgroup2', 'pstore',
  'bpf', 'autofs', 'hugetlbfs', 'mqueue', 'debugfs', 'tracefs', 'fusectl', 'configfs', 'ramfs',
  'binfmt_misc', 'rpc_pipefs', 'nsfs', 'squashfs', 'overlay',
])

// - one cpu core over the sample window, in percent. - \\
export interface core_usage {
  core   : string
  busy   : number
  user   : number
  system : number
  iowait : number
  steal  : number
}

// - one mounted filesystem, bytes. - \\
export interface disk_usage {
  mount      : string
  device     : string
  fstype     : string
  total_bytes: number
  used_bytes : number
  free_bytes : number
  used_pct   : number
  inodes_pct : number
}

// - one network interface: totals since boot plus the rate measured across the sample window. - \\
export interface net_usage {
  iface     : string
  rx_bytes  : number
  tx_bytes  : number
  rx_packets: number
  tx_packets: number
  errors    : number
  drops     : number
  rx_kbps   : number
  tx_kbps   : number
}

// - one process, ranked by cpu share or resident memory. - \\
export interface process_usage {
  pid     : number
  name    : string
  cpu_pct : number
  rss_mb  : number
  mem_pct : number
  threads : number
  state   : string
  uptime_s: number
}

// - psi stall pressure. avg fields are percent of the window during which work was stalled. - \\
export interface pressure_row {
  resource: string
  kind    : string
  avg10   : number
  avg60   : number
  avg300  : number
  total_s : number
}

export interface host_metrics {
  available : boolean
  probe_ms  : number
  notes     : string[]
  hostname  : string
  platform  : string
  arch      : string
  kernel    : string
  distro    : string
  vendor    : string
  product   : string
  uptime_s  : number
  boot_at   : string
  cpu       : Record<string, number | string>
  cores     : core_usage[]
  memory    : Record<string, number>
  pressure  : pressure_row[]
  disks     : disk_usage[]
  disk_io   : (string | number)[][]
  network   : net_usage[]
  sockets   : Record<string, number>
  processes : Record<string, number>
  top_cpu   : process_usage[]
  top_memory: process_usage[]
  app       : Record<string, number | string>
  thermal   : (string | number)[][]
}

/**
 * @description read a procfs file, returning null instead of throwing when it is absent or unreadable.
 * @param {string} path - absolute path.
 * @returns {Promise<string | null>}
 */
async function __read(path: string): Promise<string | null> {

  try {
    return await fs.readFile(path, 'utf8')
  } catch {
    return null
  }

}

/**
 * @description parse a numeric token, defaulting to zero so one malformed field cannot void a whole probe.
 * @param {unknown} value - raw token.
 * @returns {number}
 */
function __n(value: unknown): number {

  const __v = Number(value)
  return Number.isFinite(__v) ? __v : 0

}

/**
 * @description round to a fixed number of decimals.
 * @param {number} value - raw value.
 * @param {number} digits - decimal places.
 * @returns {number}
 */
function __round(value: number, digits = 1): number {

  const __f = 10 ** digits
  return Math.round(value * __f) / __f

}

// - one snapshot of /proc/stat: the aggregate cpu line, every per-core line, and the counters that sit - \\
// - underneath them.                                                                                   - \\
interface cpu_snapshot {
  total  : number[]
  cores  : Map<string, number[]>
  ctxt   : number
  intr   : number
  forks  : number
  running: number
  blocked: number
  btime  : number
}

/**
 * @description parse /proc/stat into an aggregate cpu line, per-core lines and the process counters.
 * @param {string | null} text - raw file contents.
 * @returns {cpu_snapshot}
 */
function __parse_stat(text: string | null): cpu_snapshot {

  const __out: cpu_snapshot = {
    total: [], cores: new Map(), ctxt: 0, intr: 0, forks: 0, running: 0, blocked: 0, btime: 0,
  }
  if (!text) return __out

  for (const __line of text.split('\n')) {
    const __parts = __line.trim().split(/\s+/)
    const __head  = __parts[0]
    if (__head === 'cpu')                   __out.total = __parts.slice(1).map(__n)
    else if (/^cpu\d+$/.test(__head ?? '')) __out.cores.set(__head, __parts.slice(1).map(__n))
    else if (__head === 'ctxt')             __out.ctxt = __n(__parts[1])
    else if (__head === 'intr')             __out.intr = __n(__parts[1])
    else if (__head === 'processes')        __out.forks = __n(__parts[1])
    else if (__head === 'procs_running')    __out.running = __n(__parts[1])
    else if (__head === 'procs_blocked')    __out.blocked = __n(__parts[1])
    else if (__head === 'btime')            __out.btime = __n(__parts[1])
  }
  return __out

}

/**
 * @description turn two cumulative cpu jiffy lines into percentages of the window between them.
 * @param {number[]} a - earlier sample.
 * @param {number[]} b - later sample.
 * @returns {{ busy: number; user: number; system: number; iowait: number; steal: number; idle: number }}
 */
function __cpu_delta(a: number[], b: number[]): { busy: number; user: number; system: number; iowait: number; steal: number; idle: number } {

  const __empty = { busy: 0, user: 0, system: 0, iowait: 0, steal: 0, idle: 0 }
  if (a.length < 8 || b.length < 8) return __empty

  const __d     = b.map((__v, __i) => Math.max(0, __v - (a[__i] ?? 0)))
  const __total = __d.reduce((x, y) => x + y, 0)
  if (__total <= 0) return __empty

  const __pct  = (__v: number) => __round((__v / __total) * 100, 1)
  const __idle = (__d[3] ?? 0) + (__d[4] ?? 0)
  return {
    user  : __pct((__d[0] ?? 0) + (__d[1] ?? 0)),
    system: __pct((__d[2] ?? 0) + (__d[5] ?? 0) + (__d[6] ?? 0)),
    iowait: __pct(__d[4] ?? 0),
    steal : __pct(__d[7] ?? 0),
    idle  : __pct(__idle),
    busy  : __round(100 - (__idle / __total) * 100, 1),
  }

}

/**
 * @description parse /proc/meminfo into a plain map of kilobyte values.
 * @param {string | null} text - raw file contents.
 * @returns {Record<string, number>}
 */
function __parse_meminfo(text: string | null): Record<string, number> {

  const __out: Record<string, number> = {}
  if (!text) return __out
  for (const __line of text.split('\n')) {
    const __m = __line.match(/^(\w+):\s+(\d+)/)
    if (__m) __out[__m[1]] = __n(__m[2])
  }
  return __out

}

/**
 * @description parse /proc/net/dev into per-interface cumulative counters.
 * @param {string | null} text - raw file contents.
 * @returns {Map<string, number[]>}
 */
function __parse_net(text: string | null): Map<string, number[]> {

  const __out = new Map<string, number[]>()
  if (!text) return __out
  for (const __line of text.split('\n').slice(2)) {
    const __idx = __line.indexOf(':')
    if (__idx < 0) continue
    const __name = __line.slice(0, __idx).trim()
    if (!__name || __name === 'lo') continue
    __out.set(__name, __line.slice(__idx + 1).trim().split(/\s+/).map(__n))
  }
  return __out

}

/**
 * @description read the three psi pressure files. absent on kernels built without psi, which is not an
 *   error - the report simply omits the table.
 * @returns {Promise<pressure_row[]>}
 */
async function __pressure(): Promise<pressure_row[]> {

  const __rows: pressure_row[] = []
  for (const __res of ['cpu', 'memory', 'io']) {
    const __text = await __read(`${__proc}/pressure/${__res}`)
    if (!__text) continue
    for (const __line of __text.split('\n')) {
      const __m = __line.match(/^(some|full)\s+avg10=([\d.]+)\s+avg60=([\d.]+)\s+avg300=([\d.]+)\s+total=(\d+)/)
      if (!__m) continue
      __rows.push({
        resource: __res,
        kind    : __m[1],
        avg10   : __n(__m[2]),
        avg60   : __n(__m[3]),
        avg300  : __n(__m[4]),
        total_s : __round(__n(__m[5]) / 1_000_000, 1),
      })
    }
  }
  return __rows

}

/**
 * @description every real mounted filesystem with its capacity, from /proc/mounts plus statfs.
 * @returns {Promise<disk_usage[]>}
 */
async function __disks(): Promise<disk_usage[]> {

  const __text = await __read(`${__proc}/mounts`)
  if (!__text) return []

  const __seen = new Set<string>()
  const __out : disk_usage[] = []

  for (const __line of __text.split('\n')) {
    const [__device, __mount, __fstype] = __line.split(/\s+/)
    if (!__mount || !__fstype) continue
    if (__fake_fs.has(__fstype)) continue
    if (__seen.has(__mount)) continue
    __seen.add(__mount)

    try {
      const __s     = statfsSync(__mount)
      const __block = Number(__s.bsize)
      const __total = Number(__s.blocks) * __block
      if (__total <= 0) continue
      const __free  = Number(__s.bavail) * __block
      const __used  = __total - Number(__s.bfree) * __block
      const __files = Number(__s.files)
      __out.push({
        mount      : __mount,
        device     : (__device ?? '').replace(/\\040/g, ' '),
        fstype     : __fstype,
        total_bytes: __total,
        used_bytes : __used,
        free_bytes : __free,
        used_pct   : __round((__used / __total) * 100, 1),
        inodes_pct : __files > 0 ? __round(((__files - Number(__s.ffree)) / __files) * 100, 1) : 0,
      })
    } catch {
      continue
    }
  }
  return __out.sort((a, b) => b.total_bytes - a.total_bytes)

}

/**
 * @description per-device block io totals since boot, for real disks only.
 * @returns {Promise<(string | number)[][]>}
 */
async function __disk_io(): Promise<(string | number)[][]> {

  const __text = await __read(`${__proc}/diskstats`)
  if (!__text) return []

  const __rows: (string | number)[][] = []
  for (const __line of __text.split('\n')) {
    const __p = __line.trim().split(/\s+/)
    if (__p.length < 14) continue
    const __name = __p[2]
    // - skip partitions and loop devices: the parent device already carries their io. - \\
    if (/^(loop|ram|dm-|zram)/.test(__name) || /\d$/.test(__name)) continue
    const __reads  = __n(__p[3])
    const __writes = __n(__p[7])
    if (__reads + __writes === 0) continue
    __rows.push([
      __name,
      __reads,
      __round((__n(__p[5]) * 512) / 1_048_576, 1),
      __writes,
      __round((__n(__p[9]) * 512) / 1_048_576, 1),
      __round(__n(__p[12]) / 1000, 1),
    ])
  }
  return __rows

}

/**
 * @description socket table occupancy from /proc/net/sockstat.
 * @returns {Promise<Record<string, number>>}
 */
async function __sockets(): Promise<Record<string, number>> {

  const __text = await __read(`${__proc}/net/sockstat`)
  const __out: Record<string, number> = {}
  if (!__text) return __out

  for (const __line of __text.split('\n')) {
    const __p = __line.trim().split(/\s+/)
    if (__p[0] === 'sockets:') __out.sockets_used = __n(__p[2])
    if (__p[0] === 'TCP:') {
      __out.tcp_inuse  = __n(__p[2])
      __out.tcp_orphan = __n(__p[4])
      __out.tcp_tw     = __n(__p[6])
      __out.tcp_alloc  = __n(__p[8])
    }
    if (__p[0] === 'UDP:') __out.udp_inuse = __n(__p[2])
  }
  return __out

}

/**
 * @description cpu temperatures, when the hypervisor exposes any thermal zone at all.
 * @returns {Promise<(string | number)[][]>}
 */
async function __thermal(): Promise<(string | number)[][]> {

  const __rows: (string | number)[][] = []
  try {
    const __zones = await fs.readdir('/sys/class/thermal')
    for (const __zone of __zones) {
      if (!__zone.startsWith('thermal_zone')) continue
      const __raw  = await __read(`/sys/class/thermal/${__zone}/temp`)
      const __type = await __read(`/sys/class/thermal/${__zone}/type`)
      if (!__raw) continue
      __rows.push([(__type ?? __zone).trim(), __round(__n(__raw.trim()) / 1000, 1)])
    }
  } catch {
    return __rows
  }
  return __rows

}

// - one process sampled once: cpu jiffies so far plus the static facts needed to rank and label it. - \\
interface proc_sample {
  pid    : number
  comm   : string
  state  : string
  jiffies: number
  threads: number
  rss_mb : number
  start  : number
}

/**
 * @description snapshot every process from procfs. a pid that exits mid-scan is skipped, not an error.
 * @returns {Promise<Map<number, proc_sample>>}
 */
async function __scan_processes(): Promise<Map<number, proc_sample>> {

  const __out = new Map<number, proc_sample>()
  let   __pids: string[]
  try {
    __pids = await fs.readdir(__proc)
  } catch {
    return __out
  }

  await Promise.all(__pids.map(async __entry => {
    if (!/^\d+$/.test(__entry)) return
    const __text = await __read(`${__proc}/${__entry}/stat`)
    if (!__text) return
    // - comm is wrapped in parentheses and may itself contain spaces or parentheses, so the split has - \\
    // - to start after the LAST close paren rather than at the second field.                          - \\
    const __close = __text.lastIndexOf(')')
    const __open  = __text.indexOf('(')
    if (__close < 0 || __open < 0) return
    const __comm  = __text.slice(__open + 1, __close)
    const __rest  = __text.slice(__close + 2).trim().split(/\s+/)
    __out.set(Number(__entry), {
      pid    : Number(__entry),
      comm   : __comm,
      state  : __rest[0] ?? '?',
      jiffies: __n(__rest[11]) + __n(__rest[12]),
      threads: __n(__rest[17]),
      rss_mb : __round((__n(__rest[21]) * __page_bytes) / 1_048_576, 1),
      start  : __n(__rest[19]),
    })
  }))
  return __out

}

/**
 * @description a readable process label. comm is capped at fifteen characters by the kernel, so the
 *   command line is preferred whenever it is readable.
 * @param {number} pid - process id.
 * @param {string} fallback - the kernel comm value.
 * @returns {Promise<string>}
 */
async function __process_name(pid: number, fallback: string): Promise<string> {

  const __raw = await __read(`${__proc}/${pid}/cmdline`)
  if (!__raw) return fallback
  const __parts = __raw.split('\0').filter(Boolean)
  if (__parts.length === 0) return fallback
  const __bin = (__parts[0].split('/').pop() ?? __parts[0]).slice(0, 24)
  const __arg = (__parts[1] ?? '').split('/').pop() ?? ''
  return (__arg ? `${__bin} ${__arg}` : __bin).slice(0, 46)

}

/**
 * @description collect the full vps picture: cpu per core, memory, stall pressure, disks, network,
 *   sockets, process inventory and this node process's own footprint. rates are measured across a short
 *   sampling window rather than reported as since-boot totals.
 * @returns {Promise<host_metrics>}
 */
export async function collect_host_metrics(): Promise<host_metrics> {

  const __t0    = Date.now()
  const __notes : string[] = []
  const __linux = process.platform === 'linux'

  const __base: host_metrics = {
    available : __linux,
    probe_ms  : 0,
    notes     : __notes,
    hostname  : os.hostname(),
    platform  : `${process.platform} ${os.release()}`,
    arch      : process.arch,
    kernel    : os.release(),
    distro    : '',
    vendor    : '',
    product   : '',
    uptime_s  : Math.round(os.uptime()),
    boot_at   : new Date(Date.now() - os.uptime() * 1000).toISOString(),
    cpu       : {},
    cores     : [],
    memory    : {},
    pressure  : [],
    disks     : [],
    disk_io   : [],
    network   : [],
    sockets   : {},
    processes : {},
    top_cpu   : [],
    top_memory: [],
    app       : {},
    thermal   : [],
  }

  // - the node process's own footprint is available on every platform, so it is filled in first. - \\
  const __mem_usage = process.memoryUsage()
  const __cpu_usage = process.cpuUsage()
  __base.app = {
    node_version : process.version,
    pid          : process.pid,
    uptime_s     : Math.round(process.uptime()),
    rss_mb       : __round(__mem_usage.rss / 1_048_576, 1),
    heap_used_mb : __round(__mem_usage.heapUsed / 1_048_576, 1),
    heap_total_mb: __round(__mem_usage.heapTotal / 1_048_576, 1),
    external_mb  : __round(__mem_usage.external / 1_048_576, 1),
    array_mb     : __round(__mem_usage.arrayBuffers / 1_048_576, 1),
    cpu_user_s   : __round(__cpu_usage.user / 1_000_000, 1),
    cpu_system_s : __round(__cpu_usage.system / 1_000_000, 1),
  }

  if (!__linux) {
    __notes.push('procfs is unavailable on this platform, so only the portable runtime figures were collected')
    const __total = os.totalmem()
    const __free  = os.freemem()
    __base.cpu = {
      model  : os.cpus()[0]?.model ?? 'unknown',
      cores  : os.cpus().length,
      load_1 : __round(os.loadavg()[0], 2),
      load_5 : __round(os.loadavg()[1], 2),
      load_15: __round(os.loadavg()[2], 2),
    }
    __base.memory = {
      total_mb    : Math.round(__total / 1_048_576),
      available_mb: Math.round(__free / 1_048_576),
      used_mb     : Math.round((__total - __free) / 1_048_576),
      used_pct    : __round(((__total - __free) / __total) * 100, 1),
    }
    __base.probe_ms = Date.now() - __t0
    return __base
  }

  // - first sample of every cumulative counter, then a short wait, then the second one. everything that - \\
  // - is not a rate is read once, in parallel with the wait.                                            - \\
  const [__stat_a, __net_a, __procs_a] = await Promise.all([
    __read(`${__proc}/stat`).then(__parse_stat),
    __read(`${__proc}/net/dev`).then(__parse_net),
    __scan_processes(),
  ])
  const __wall_a = Date.now()

  const [, __cpuinfo, __meminfo_raw, __loadavg, __file_nr, __os_release, __vendor, __product,
         __pressure_rows, __disks_out, __disk_io_out, __sockets_out, __thermal_out] = await Promise.all([
    new Promise(resolve => setTimeout(resolve, __sample_ms)),
    __read(`${__proc}/cpuinfo`),
    __read(`${__proc}/meminfo`),
    __read(`${__proc}/loadavg`),
    __read(`${__proc}/sys/fs/file-nr`),
    __read('/etc/os-release'),
    __read('/sys/class/dmi/id/sys_vendor'),
    __read('/sys/class/dmi/id/product_name'),
    __pressure(),
    __disks(),
    __disk_io(),
    __sockets(),
    __thermal(),
  ])

  const [__stat_b, __net_b, __procs_b] = await Promise.all([
    __read(`${__proc}/stat`).then(__parse_stat),
    __read(`${__proc}/net/dev`).then(__parse_net),
    __scan_processes(),
  ])
  const __window_s = Math.max(0.001, (Date.now() - __wall_a) / 1000)

  // - identity - \\
  const __pretty = (__os_release ?? '').match(/^PRETTY_NAME="?([^"\n]+)"?/m)
  __base.distro  = __pretty ? __pretty[1] : ''
  __base.vendor  = (__vendor ?? '').trim()
  __base.product = (__product ?? '').trim()
  if (__stat_b.btime > 0) {
    __base.boot_at  = new Date(__stat_b.btime * 1000).toISOString()
    __base.uptime_s = Math.round(Date.now() / 1000 - __stat_b.btime)
  }

  // - cpu - \\
  const __model   = (__cpuinfo ?? '').match(/^model name\s*:\s*(.+)$/m)
  const __mhz     = (__cpuinfo ?? '').match(/^cpu MHz\s*:\s*([\d.]+)$/m)
  const __cores_n = __stat_b.cores.size || os.cpus().length || 1
  const __overall = __cpu_delta(__stat_a.total, __stat_b.total)
  const __load    = (__loadavg ?? '').trim().split(/\s+/)

  __base.cpu = {
    model        : __model ? __model[1].trim() : (os.cpus()[0]?.model ?? 'unknown'),
    cores        : __cores_n,
    mhz          : __mhz ? __round(__n(__mhz[1]), 0) : 0,
    busy_pct     : __overall.busy,
    user_pct     : __overall.user,
    system_pct   : __overall.system,
    iowait_pct   : __overall.iowait,
    steal_pct    : __overall.steal,
    idle_pct     : __overall.idle,
    load_1       : __round(__n(__load[0]), 2),
    load_5       : __round(__n(__load[1]), 2),
    load_15      : __round(__n(__load[2]), 2),
    load_per_core: __round(__n(__load[0]) / __cores_n, 2),
    ctx_per_s    : Math.round((__stat_b.ctxt - __stat_a.ctxt) / __window_s),
    intr_per_s   : Math.round((__stat_b.intr - __stat_a.intr) / __window_s),
    forks_per_s  : Math.round((__stat_b.forks - __stat_a.forks) / __window_s),
    runnable     : __stat_b.running,
    blocked      : __stat_b.blocked,
  }

  __base.cores = [...__stat_b.cores.keys()].sort().map(__key => {
    const __d = __cpu_delta(__stat_a.cores.get(__key) ?? [], __stat_b.cores.get(__key) ?? [])
    return { core: __key, busy: __d.busy, user: __d.user, system: __d.system, iowait: __d.iowait, steal: __d.steal }
  })

  // - memory. "used" follows the modern definition, total minus available, because buffers and page  - \\
  // - cache are reclaimable and counting them as used makes every healthy box look full.             - \\
  const __mi        = __parse_meminfo(__meminfo_raw)
  const __mb        = (__kb: number) => Math.round(__kb / 1024)
  const __mem_total = __mi.MemTotal ?? 0
  const __mem_avail = __mi.MemAvailable ?? __mi.MemFree ?? 0
  const __swap_tot  = __mi.SwapTotal ?? 0
  const __swap_free = __mi.SwapFree ?? 0

  __base.memory = {
    total_mb       : __mb(__mem_total),
    available_mb   : __mb(__mem_avail),
    used_mb        : __mb(Math.max(0, __mem_total - __mem_avail)),
    free_mb        : __mb(__mi.MemFree ?? 0),
    buffers_mb     : __mb(__mi.Buffers ?? 0),
    cached_mb      : __mb((__mi.Cached ?? 0) + (__mi.SReclaimable ?? 0)),
    shared_mb      : __mb(__mi.Shmem ?? 0),
    slab_mb        : __mb(__mi.Slab ?? 0),
    dirty_mb       : __mb(__mi.Dirty ?? 0),
    writeback_mb   : __mb(__mi.Writeback ?? 0),
    mapped_mb      : __mb(__mi.Mapped ?? 0),
    committed_mb   : __mb(__mi.Committed_AS ?? 0),
    commit_limit_mb: __mb(__mi.CommitLimit ?? 0),
    used_pct       : __mem_total > 0 ? __round(((__mem_total - __mem_avail) / __mem_total) * 100, 1) : 0,
    swap_total_mb  : __mb(__swap_tot),
    swap_used_mb   : __mb(Math.max(0, __swap_tot - __swap_free)),
    swap_pct       : __swap_tot > 0 ? __round(((__swap_tot - __swap_free) / __swap_tot) * 100, 1) : 0,
  }

  __base.pressure = __pressure_rows
  __base.disks    = __disks_out
  __base.disk_io  = __disk_io_out
  __base.sockets  = __sockets_out
  __base.thermal  = __thermal_out

  if (__pressure_rows.length === 0) {
    __notes.push('this kernel does not expose pressure stall information, so the stall table is omitted')
  }

  // - network. totals are since boot; the kbps columns are measured across the sampling window. - \\
  __base.network = [...__net_b.entries()].map(([__iface, __b]) => {
    const __a = __net_a.get(__iface) ?? []
    return {
      iface     : __iface,
      rx_bytes  : __b[0] ?? 0,
      tx_bytes  : __b[8] ?? 0,
      rx_packets: __b[1] ?? 0,
      tx_packets: __b[9] ?? 0,
      errors    : (__b[2] ?? 0) + (__b[10] ?? 0),
      drops     : (__b[3] ?? 0) + (__b[11] ?? 0),
      rx_kbps   : __round((Math.max(0, (__b[0] ?? 0) - (__a[0] ?? 0)) / __window_s) / 1024, 1),
      tx_kbps   : __round((Math.max(0, (__b[8] ?? 0) - (__a[8] ?? 0)) / __window_s) / 1024, 1),
    }
  }).sort((a, b) => (b.rx_bytes + b.tx_bytes) - (a.rx_bytes + a.tx_bytes))

  // - process inventory - \\
  const __states: Record<string, number> = {}
  let   __threads = 0
  for (const __p of __procs_b.values()) {
    __states[__p.state] = (__states[__p.state] ?? 0) + 1
    __threads += __p.threads
  }
  const __fd = (__file_nr ?? '').trim().split(/\s+/)
  __base.processes = {
    total       : __procs_b.size,
    threads     : __threads,
    running     : __states.R ?? 0,
    sleeping    : (__states.S ?? 0) + (__states.I ?? 0),
    disk_sleep  : __states.D ?? 0,
    stopped     : (__states.T ?? 0) + (__states.t ?? 0),
    zombie      : __states.Z ?? 0,
    fd_open     : __n(__fd[0]) - __n(__fd[1]),
    fd_allocated: __n(__fd[0]),
  }

  // - cpu share per process across the same window as the aggregate figure, so the two agree. - \\
  const __jiffy_window = __window_s * __clk_tck
  const __ranked: process_usage[] = [...__procs_b.values()].map(__p => {
    const __was = __procs_a.get(__p.pid)
    // - a process born inside the window has no earlier sample; charging it its whole lifetime cpu    - \\
    // - would report an impossible share, so it starts from zero.                                     - \\
    const __delta = __was && __was.start === __p.start ? Math.max(0, __p.jiffies - __was.jiffies) : 0
    return {
      pid     : __p.pid,
      name    : __p.comm,
      cpu_pct : __jiffy_window > 0 ? __round((__delta / __jiffy_window) * 100, 1) : 0,
      rss_mb  : __p.rss_mb,
      mem_pct : __mem_total > 0 ? __round(((__p.rss_mb * 1024) / __mem_total) * 100, 1) : 0,
      threads : __p.threads,
      state   : __p.state,
      uptime_s: __stat_b.btime > 0 ? Math.round(Date.now() / 1000 - __stat_b.btime - __p.start / __clk_tck) : 0,
    }
  })

  const __top_cpu = __ranked.filter(__p => __p.cpu_pct > 0).sort((a, b) => b.cpu_pct - a.cpu_pct).slice(0, __top_n)
  const __top_mem = [...__ranked].sort((a, b) => b.rss_mb - a.rss_mb).slice(0, __top_n)

  const __label = async (__rows: process_usage[]) => {
    await Promise.all(__rows.map(async __row => { __row.name = await __process_name(__row.pid, __row.name) }))
    return __rows
  }
  __base.top_cpu    = await __label(__top_cpu)
  __base.top_memory = await __label(__top_mem)

  __base.probe_ms = Date.now() - __t0
  return __base

}
