// - curated mock data for the marketing hero dashboard preview. fed into the SAME shared view as - \\
// - the real dashboard (<DashboardOverview/>), so shapes here track the live models exactly — a    - \\
// - drift in analytics_overview_response / account_project surfaces as a tsc error here.            - \\
// -                                                                                                  - \\
// - numbers are hand-tuned to always look healthy (busy charts, many regions, popular games). time  - \\
// - series are built relative to Date.now() AT MOUNT (the preview is client-only via next/dynamic    - \\
// - ssr:false, so build_preview_data runs only in the browser — no SSR/hydration mismatch).          - \\
import type { analytics_overview_response,
              account_project,
              account_project_script,
              account_project_settings,
              exec_chart_point,
              script_chart_point,
              exec_daily_point,
              top_executor_entry }      from '@/models'

// !!! TIME CONSTANTS !!! \\

const __day_s  = 86_400
const __hour_s = 3_600

// !!! DETERMINISTIC WIGGLE !!! \\

// - organic-looking but stable curve: two summed sines so it doesn't read as a clean wave. clamped - \\
// - to >= 0 and rounded. base = typical level, amp = swing.                                         - \\
function __wave(i: number, base: number, amp: number, phase = 0): number {

  const v = base + amp * Math.sin(i * 0.7 + phase) + amp * 0.4 * Math.sin(i * 0.27 + phase * 2)
  return Math.max(0, Math.round(v))

}

// !!! SCRIPT REGISTRY !!! \\

// - fixed uuids so the script-chart series keys (`sc_<uuid-no-dashes>`) stay consistent with the    - \\
// - projects passed to the view — that's how DashboardOverview maps lines to script names + colors.  - \\
interface preview_script {
  uuid     : string
  name     : string
  base     : number
  amp      : number
  // - raw numeric version (the real schema stores it this way; fmt_version → "v1.2.4.0"). - \\
  version  : string
  // - hours since the script was last edited; drives the "Last Updated" column off `now`. - \\
  edited_h : number
  // - script_enabled → single status badge: Active (true) / Disabled (false). - \\
  enabled  : boolean
}

// - script names are Korean person-name style (Hangul), per design. - \\
const __scripts: preview_script[] = [
  { uuid: '11111111-1111-4111-8111-111111111111', name: '김소현', base: 320, amp: 90, version: '1240', edited_h: 5,   enabled: true  },
  { uuid: '22222222-2222-4222-8222-222222222222', name: '박지훈', base: 240, amp: 70, version: '1130', edited_h: 28,  enabled: true  },
  { uuid: '33333333-3333-4333-8333-333333333333', name: '이서연', base: 180, amp: 55, version: '1080', edited_h: 52,  enabled: true  },
  { uuid: '44444444-4444-4444-8444-444444444444', name: '정민준', base: 130, amp: 48, version: '970',  edited_h: 96,  enabled: false },
  { uuid: '55555555-5555-4555-8555-555555555555', name: '최예린', base: 95,  amp: 36, version: '860',  edited_h: 140, enabled: true  },
]

// - fixed "recent" anchor for project/script timestamps (avoids Date.now at module load). ~Jun 2026. - \\
const __recent_unx = 1_782_600_000

const __sc_key = (uuid: string) => `sc_${uuid.replace(/-/g, '')}`

// !!! STATIC PROJECTS !!! \\

const __settings: account_project_settings = {
  instance_limit        : 0,
  rbx_account_limit     : 0,
  hwid_reset_cd         : 86_400,
  allow_hwid_reset      : true,
  allow_hwid_cloned_keys: false,
  allow_multiple_keys   : false,
  hwidless              : false,
  delete_expired_keys   : false,
  exec_logs_wh          : '',
  alert_logs_wh         : '',
  on_deploy_logs_wh     : '',
}

/**
 * @description build a fully-typed mock project script row from a registry entry
 * @param {preview_script} s        - registry entry (uuid + name)
 * @param {number}         sessions - live session count to show
 * @returns {account_project_script}
 */
function __mk_script(s: preview_script, sessions: number): account_project_script {

  return {
    uuid                : s.uuid,
    name                : s.name,
    version             : s.version,
    freeforall          : false,
    devconsoles         : false,
    heartbeat           : true,
    fastmode            : true,
    script_enabled      : s.enabled,
    hardened            : false,
    needs_update        : false,
    last_edit_un        : __recent_unx - s.edited_h * __hour_s,
    created_at_unx      : __recent_unx - 30 * __day_s,
    auto_security_update: true,
    active_sessions     : sessions,
  }

}

// - curated projects — drive the Script Execution tab series + (if ever un-hidden) the sessions ring. - \\
export const PREVIEW_PROJECTS: account_project[] = [
  {
    uuid          : 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    name          : 'Aegis Hub',
    desc          : 'Flagship multi-game hub',
    created_at_unx : __recent_unx - 60 * __day_s,
    settings      : __settings,
    active_sessions: 612,
    scripts       : [
      __mk_script(__scripts[0], 248),
      __mk_script(__scripts[1], 196),
      __mk_script(__scripts[2], 168),
    ],
  },
  {
    uuid          : 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    name          : 'Premium Suite',
    desc          : 'Subscriber-only scripts',
    created_at_unx : __recent_unx - 60 * __day_s,
    settings      : __settings,
    active_sessions: 287,
    scripts       : [
      __mk_script(__scripts[3], 162),
      __mk_script(__scripts[4], 125),
    ],
  },
]

// !!! STATIC GAMES + ICONS !!! \\

// - real Roblox CDN icon URLs (180-day cached). next/image allows **.rbxcdn.com (see next.config). - \\
// - if a URL ever expires the view just falls back to its placeholder — graceful, easy to refresh.   - \\
export const PREVIEW_GAME_ICONS: Record<string, string> = {
  '2753915549': 'https://tr.rbxcdn.com/180DAY-a64f70da20fc1e80ee76fe5d49c1be0a/150/150/Image/Png/noFilter',
  '4924922222': 'https://tr.rbxcdn.com/180DAY-fba0af630ff4fcbfa247f30c7a0c8420/150/150/Image/Png/noFilter',
  '920587237' : 'https://tr.rbxcdn.com/180DAY-b5cbc16a2caed24c5b58abffee7da37e/150/150/Image/Png/noFilter',
  '1962086868': 'https://tr.rbxcdn.com/180DAY-9704151d9c8a70e7ebe0ced8cb2b95c1/150/150/Image/Png/noFilter',
  '6516141723': 'https://tr.rbxcdn.com/180DAY-53f81a48fb348823169b97fd42a1094a/150/150/Image/Png/noFilter',
}

const __top_games = [
  { name: 'Blox Fruits',       pid: 2753915549, count: 18420 },
  { name: 'Brookhaven 🏡 RP',  pid: 4924922222, count: 14110 },
  { name: 'Adopt Me!',         pid: 920587237,  count: 9230  },
  { name: 'Tower of Hell',     pid: 1962086868, count: 6740  },
  { name: 'DOORS',             pid: 6516141723, count: 4980  },
]

// !!! STATIC BREAKDOWNS !!! \\

const __platform_pie = [
  { name: 'Desktop', value: 38420 },
  { name: 'Mobile',  value: 21880 },
]

const __executor_pie = [
  { name: 'Wave',     value: 18230 },
  { name: 'Solara',   value: 14110 },
  { name: 'Velocity', value: 9870  },
  { name: 'Codex',    value: 7640  },
  { name: 'Others',   value: 10450 },
]

// - region keyed by ISO alpha-2 (matches CF-IPCountry + globe.json ISO_A2) so the choropleth fills. - \\
const __top_region = [
  { region: 'US', count: 14820 },
  { region: 'ID', count: 11230 },
  { region: 'BR', count: 8940  },
  { region: 'PH', count: 6610  },
  { region: 'GB', count: 5230  },
  { region: 'DE', count: 4120  },
  { region: 'RU', count: 3870  },
  { region: 'FR', count: 3010  },
  { region: 'TR', count: 2740  },
  { region: 'IN', count: 2210  },
  { region: 'CA', count: 1980  },
  { region: 'AU', count: 1640  },
]

// !!! TOP EXECUTORS PER SLOT !!! \\

// - tooltip body lists top executors for the hovered slot, keyed by the slot's unix-second ts. fill - \\
// - every exec slot (daily + hourly) so hovering anywhere shows a believable breakdown summing ~total. - \\
function __slot_executors(slot_total: number): top_executor_entry[] {

  return [
    { executor: 'Wave',     c: 'US', total: Math.round(slot_total * 0.34) },
    { executor: 'Solara',   c: 'ID', total: Math.round(slot_total * 0.26) },
    { executor: 'Velocity', c: 'BR', total: Math.round(slot_total * 0.21) },
    { executor: 'Codex',    c: 'PH', total: Math.round(slot_total * 0.13) },
  ]

}

// !!! BUILDER !!! \\

export interface preview_data {
  overview  : analytics_overview_response
  projects  : account_project[]
  game_icons: Record<string, string>
}

/**
 * @description build the full mock analytics overview with time series anchored to "now". call once
 *   at mount (client-only) so the chart x-axes read as current. pure given the clock.
 * @returns {preview_data}
 */
export function build_preview_data(): preview_data {

  const now_s    = Math.floor(Date.now() / 1000)
  const today0_s = Math.floor(now_s / __day_s)  * __day_s   // - UTC midnight today -
  const cur_hr_s = Math.floor(now_s / __hour_s) * __hour_s  // - top of current hour -

  // - local midnight (for the 24h daily slots, which the view fills in local tz) - \\
  const __lm = new Date()
  __lm.setHours(0, 0, 0, 0)
  const lm_s = Math.floor(__lm.getTime() / 1000)

  const top_executors: Record<string, top_executor_entry[]> = {}

  // - 30 daily execution points (oldest → today) - \\
  const execution_chart: exec_chart_point[] = []
  for (let i = 0; i < 30; i++) {
    const t_unix  = today0_s - (29 - i) * __day_s
    const desktop = __wave(i, 1180, 360, 0.4)
    const mobile  = __wave(i, 760,  240, 1.9)
    execution_chart.push({ t_unix, desktop, mobile })
    top_executors[String(t_unix)] = __slot_executors(desktop + mobile)
  }

  // - 24 hourly execution points (today) - \\
  const hourly_exec_chart: exec_chart_point[] = []
  for (let h = 0; h < 24; h++) {
    const t_unix  = cur_hr_s - (23 - h) * __hour_s
    const desktop = __wave(h, 78, 34, 0.6)
    const mobile  = __wave(h, 52, 24, 2.1)
    hourly_exec_chart.push({ t_unix, desktop, mobile })
    top_executors[String(t_unix)] = __slot_executors(desktop + mobile)
  }

  // - per-script series (daily + hourly), keyed by sc_<uuid> - \\
  const script_chart: script_chart_point[] = []
  for (let i = 0; i < 30; i++) {
    const point: script_chart_point = { t_unix: today0_s - (29 - i) * __day_s }
    __scripts.forEach((s, si) => { point[__sc_key(s.uuid)] = __wave(i, s.base, s.amp, si * 0.8) })
    script_chart.push(point)
  }

  const hourly_script_chart: script_chart_point[] = []
  for (let h = 0; h < 24; h++) {
    const point: script_chart_point = { t_unix: cur_hr_s - (23 - h) * __hour_s }
    __scripts.forEach((s, si) => { point[__sc_key(s.uuid)] = __wave(h, s.base / 12, s.amp / 10, si * 0.8) })
    hourly_script_chart.push(point)
  }

  // - daily activity (7 days): total execs vs FFA subset - \\
  const __date_fmt  = new Intl.DateTimeFormat('en', { month: 'short', day: '2-digit' })
  const daily_chart: exec_daily_point[] = []
  for (let i = 0; i < 7; i++) {
    const day_s0 = today0_s - (6 - i) * __day_s
    const total  = __wave(i, 2100, 520, 0.3)
    const unique = Math.round(total * 0.42)
    daily_chart.push({ date: __date_fmt.format(new Date(day_s0 * 1000)), total, unique })
  }

  // - hourly daily slots (local midnight → now); view's __fill_24h_slots matches on ts - \\
  const hourly_daily_chart: exec_daily_point[] = []
  let exec_today = 0
  for (let ts = lm_s; ts <= cur_hr_s; ts += __hour_s) {
    const idx    = Math.round((ts - lm_s) / __hour_s)
    const total  = __wave(idx, 132, 52, 0.5)
    const unique = Math.round(total * 0.4)
    hourly_daily_chart.push({ date: '', total, unique, ts })
    exec_today += hourly_exec_chart[Math.min(idx, 23)]?.desktop ?? 0
    exec_today += hourly_exec_chart[Math.min(idx, 23)]?.mobile  ?? 0
  }

  const overview: analytics_overview_response = {
    stats: {
      t_exc                     : 1_284_930,
      t_user                    : 48_210,
      t_execution_today         : exec_today,
      t_cracker_banned          : 1_240,
      t_user_yesterday          : 47_180,
      t_cracker_banned_yesterday: 1_190,
    },
    execution_chart,
    script_chart,
    top_executors,
    daily_chart,
    platform_pie : __platform_pie,
    executor_pie : __executor_pie,
    top_region   : __top_region,
    top_games    : __top_games,
    hourly_exec_chart,
    hourly_script_chart,
    hourly_daily_chart,
  }

  return { overview, projects: PREVIEW_PROJECTS, game_icons: PREVIEW_GAME_ICONS }

}
