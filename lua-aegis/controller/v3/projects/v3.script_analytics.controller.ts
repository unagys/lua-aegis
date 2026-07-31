import { NextRequest, NextResponse }   from 'next/server'
import * as rate_limit                 from '@core/security/rateLimit'
import * as middleware                 from '@core/security/requestGuard'
import * as models                     from '@/models'
import { __rl_api_public,
         __auth_uuid_re }             from '@/lib/constants'
import { fail_code_label }             from '@/lib/failure_labels'
import { percentiles, mean }           from '@/lib/percentiles'
import * as projects                   from '@core/database/dal/projects'
import * as users_dal                  from '@core/database/dal/users'
import * as analytics_dal              from '@core/database/dal/analytics'
import * as loader_debug               from '@core/database/dal/loader_debug_daily'
import * as exec_log                   from '@core/cache/exec_log'
import { sessions_live_detail_by_script,
         type session_live_row,
         type session_live_result }        from '@core/database/dal/sessions'
import { roblox_user_lookup }              from '@/controller/v3/roblox/v3.roblox_user.controller'
import { fetch_game_icons }               from '@/controller/v3/roblox/v3.roblox_thumbnails.controller'
import { make_endpoint_cache }         from '@core/cache/_simple_endpoint_cache'
import { require_project_permission }  from '@core/security/workspace_access'
import { workspace_error_response }    from '@/controller/v3/workspaces/v3.workspace_helpers'
import type { script_analytics_response,
              script_daily_point,
              script_fail_series,
              script_fail_row,
              script_perf_block,
              script_perf_executor_row,
              script_accounts_block,
              script_account_row,
              script_kicks_block,
              script_kick_message_row,
              }                        from '@/models'
import type { debug_beacon_perf_row }  from '@core/database/dal/loader_debug_daily'

// - per-script analytics for the script detail modal's Analytics tab. deliberately assembled from      - \\
// - sources that are already cheap: the daily rollup (never raw activity — see                          - \\
// - docs/egress-optimization-plan.md), the per-script Redis counters written by exec_log, and the        - \\
// - loader performance beacons. 60s cache because none of the inputs move faster than that.             - \\
const __script_analytics_cache = make_endpoint_cache('projects:script_analytics', 60)

// - allowed windows. 30 is the ceiling because the analytics rollup is retained 30 days. - \\
const __allowed_days: ReadonlySet<number> = new Set([7, 30])

/**
 * @description the WIB calendar day as `YYYY-MM-DD`, matching the day key the loader telemetry and the
 *   per-script Redis counters use so a window means the same thing on both sides.
 * @param {Date} at - instant to resolve.
 * @returns {string}
 */
function __wib_day(at: Date): string {

  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(at)

}

/**
 * @description collect one numeric field out of the beacon rows, dropping nulls and non-finite values.
 * @param {debug_beacon_perf_row[]} rows
 * @param {(row: debug_beacon_perf_row) => number | null} pick
 * @returns {number[]}
 */
function __samples(
  rows: debug_beacon_perf_row[],
  pick: (row: debug_beacon_perf_row) => number | null,
): number[] {

  const __out: number[] = []
  for (const __row of rows) {
    const __value = pick(__row)
    if (typeof __value === 'number' && Number.isFinite(__value)) __out.push(__value)
  }
  return __out

}

// - script startup = end-to-end minus the loader's own window. clamped at 0 because an older beacon can - \\
// - carry loader_s = load_s (the pre-131 fallback), which would otherwise read as a negative cost.      - \\
const __script_startup = (row: debug_beacon_perf_row): number | null => {

  if (row.loader_s == null || !Number.isFinite(row.loader_s)) return null
  return Math.max(0, row.load_s - row.loader_s)

}

/**
 * @description build the performance block: the customer script's own startup percentiles, the FPS pair
 *   that brackets its execution, and a per-executor table. every aggregate is computed only over rows
 *   that actually carry the field, so old and new loader builds can coexist. loader-side timings and
 *   phase breakdowns stay server-side — they are Lua Aegis internals, not owner-facing numbers.
 * @param {debug_beacon_perf_row[]} rows
 * @returns {script_perf_block}
 */
function __build_perf(rows: debug_beacon_perf_row[]): script_perf_block {

  const __fps_before_avg = mean(__samples(rows, r => r.fps_avg))
  const __fps_after_avg  = mean(__samples(rows, r => r.fps_post_avg))

  // - per-executor rows, biggest sample first. an executor with a single beacon still shows its count - \\
  // - so the reader can see the sample is thin instead of seeing a fabricated percentile.             - \\
  const __by_executor_rows = new Map<string, debug_beacon_perf_row[]>()
  for (const __row of rows) {
    const __key = __row.executor || 'Unknown'
    const __bucket = __by_executor_rows.get(__key) ?? []
    __bucket.push(__row)
    __by_executor_rows.set(__key, __bucket)
  }

  const __by_executor: script_perf_executor_row[] = []
  for (const [__executor, __rows] of __by_executor_rows) {
    __by_executor.push({
      executor      : __executor,
      samples       : __rows.length,
      script_p50    : percentiles(__samples(__rows, __script_startup))?.p50 ?? null,
      fps_before_avg: mean(__samples(__rows, r => r.fps_avg)),
      fps_after_avg : mean(__samples(__rows, r => r.fps_post_avg)),
    })
  }
  __by_executor.sort((a, b) => b.samples - a.samples)

  const __fps_before_min = __samples(rows, r => r.fps_min)
  const __fps_after_min  = __samples(rows, r => r.fps_post_min)

  return {
    samples      : rows.length,
    script_s     : percentiles(__samples(rows, __script_startup)),
    fps_before   : __fps_before_avg != null && __fps_before_min.length > 0
      ? { avg: __fps_before_avg, min: Math.round(Math.min(...__fps_before_min) * 100) / 100 }
      : null,
    fps_after    : __fps_after_avg != null && __fps_after_min.length > 0
      ? { avg: __fps_after_avg, min: Math.round(Math.min(...__fps_after_min) * 100) / 100 }
      : null,
    // - the script's measured FPS cost. only meaningful when both windows were sampled. - \\
    fps_delta_pct: __fps_before_avg != null && __fps_after_avg != null && __fps_before_avg > 0
      ? Math.round(((__fps_after_avg - __fps_before_avg) / __fps_before_avg) * 1000) / 10
      : null,
    by_executor  : __by_executor,
  }

}

/**
 * @description GET /api/v3/projects/:project_uuid/scripts/:script_uuid/analytics?days=7|30
 *   per-script analytics for the Analytics tab: execution trend, failure funnel, and loader / script
 *   performance. owner-scoped through workspace permissions; the script must belong to the project.
 * @param {NextRequest} req
 * @param {{ project_uuid: string; script_uuid: string }} params
 * @returns {Promise<NextResponse>} 200 script_analytics_response | 400 | 401 | 403 | 404 | 429 | 500
 */
export async function handle_script_analytics(
  req   : NextRequest,
  params: { project_uuid: string; script_uuid: string },
): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`script_analytics:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const { project_uuid, script_uuid } = params
  if (!__auth_uuid_re.test(project_uuid) || !__auth_uuid_re.test(script_uuid)) {
    return NextResponse.json(models.err_response('Bad request', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  const __raw_days = req.nextUrl.searchParams.get('days')
  const __days     = __raw_days === null ? 7 : Number(__raw_days)
  if (!__allowed_days.has(__days)) {
    return NextResponse.json(models.err_response('Unsupported range', 'BAD_REQUEST'), { status: 400, headers: hdrs })
  }

  let access
  try {
    access = await require_project_permission(req, project_uuid, 'analytics_view')
  } catch (error) {
    return workspace_error_response(error, hdrs)
  }
  const owner_id = access.context.owner_id

  // - the script must belong to THIS project (defense-in-depth against a cross-project script_uuid). - \\
  const script = await projects.script_by_id(script_uuid).catch(() => null)
  if (!script || script.project_id !== access.project.id) {
    return NextResponse.json(models.err_response('Script not found', 'NOT_FOUND'), { status: 404, headers: hdrs })
  }

  const __cache_id = `${owner_id}:${project_uuid}:${script_uuid}:${__days}`
  const __cached   = await __script_analytics_cache.get(__cache_id)
  if (__cached) {
    return NextResponse.json(models.ok_response(__cached as unknown as script_analytics_response), { headers: hdrs })
  }

  const __now      = new Date()
  const __today    = __wib_day(__now)
  const __from_day = __wib_day(new Date(__now.getTime() - (__days - 1) * 24 * 60 * 60 * 1000))
  const __since_s  = Math.floor(__now.getTime() / 1000) - __days * 24 * 60 * 60

  const [__rollup, __tally_days, __beacons, __unique_users, __live, __game_kicks] = await Promise.all([
    analytics_dal.analytics_script_daily(access.project.id, script_uuid, __from_day, __today).catch(() => new Map<string, number>()),
    exec_log.read_script_tally_days(script_uuid, __days),
    loader_debug.beacons_for_script(script_uuid, __from_day, __today).catch(() => [] as debug_beacon_perf_row[]),
    users_dal.users_count_active_since_by_script(script_uuid, __since_s).catch(() => 0),
    sessions_live_detail_by_script(script_uuid, __max_account_rows)
      .catch(() => ({ rows: [], count: 0 }) as session_live_result),
    exec_log.read_game_kicks(script_uuid, __days).catch(() => [] as exec_log.game_kick_entry[]),
  ])

  const __live_sessions = __live.rows

  // - the game kicks the SCRIPT itself issued (reported over the v9 heartbeat). Lua Aegis's own auth   - \\
  // - kicks never enter this list, so the leaderboard is the owner's own kicks. resolve a game icon for - \\
  // - the distinct places, best-effort + bounded, through the shared Roblox thumbnails proxy.            - \\
  const __kick_place_ids = [...new Set(__game_kicks
    .map(k => k.place_id)
    .filter((id): id is number => typeof id === 'number' && Number.isFinite(id))
    .map(String))]
  const __place_icons = await fetch_game_icons(__kick_place_ids).catch(() => new Map<string, string>())

  // - identities for the live sessions: one batched key read, then Roblox names/headshots from the - \
  // - cached proxy for a bounded number of distinct uids.                                          - \
  const __session_user_ids = [...new Set(__live_sessions.map(s => s.user_id).filter((id): id is string => typeof id === 'string'))]
  const __session_uids     = [...new Set(__live_sessions
    .map(s => __meta_string(s.metadata, 'uid'))
    .filter((uid): uid is string => typeof uid === 'string'))]
    .slice(0, __max_roblox_lookups)

  const [__profiles, __roblox_hits] = await Promise.all([
    users_dal.users_profiles_by_ids(__session_user_ids).catch(() => [] as users_dal.user_profile_row[]),
    Promise.all(__session_uids.map(uid => roblox_user_lookup(uid).catch(() => null))),
  ])

  const __roblox = new Map<string, { username: string; display_name: string; avatar_url: string }>()
  for (const __hit of __roblox_hits) {
    if (__hit) __roblox.set(__hit.id, { username: __hit.username, display_name: __hit.display_name, avatar_url: __hit.avatar_url })
  }

  // - window totals are summed from the same per-day rows the chart plots, so the two can never - \\
  // - disagree. - \\
  const __tally = { ok: 0, fail: 0, codes: {} as Record<string, number>, executors: {} as Record<string, number> }
  for (const __day of __tally_days) {
    __tally.ok   += __day.ok
    __tally.fail += __day.fail
    for (const [__code, __count] of Object.entries(__day.codes))     __tally.codes[__code]     = (__tally.codes[__code]     ?? 0) + __count
    for (const [__name, __count] of Object.entries(__day.executors)) __tally.executors[__name] = (__tally.executors[__name] ?? 0) + __count
  }

  // - the codes that get their own trend line: biggest in the window first. - \\
  const __fail_series: script_fail_series[] = Object.entries(__tally.codes)
    .sort((a, b) => b[1] - a[1])
    .slice(0, __max_fail_series)
    .map(([__code]) => {
      const __label = fail_code_label(__code)
      return { code: __label.code, label: __label.label }
    })

  const __tally_by_day = new Map(__tally_days.map(__day => [__day.day, __day]))

  // - zero-filled trend so the chart has one point per day even before a counter wrote a row. success  - \\
  // - comes from the durable daily rollup (30 days of history); the failure lines come from the         - \\
  // - per-script counters, which only start at the day this shipped.                                    - \\
  const __daily: script_daily_point[] = []
  for (let __i = __days - 1; __i >= 0; __i--) {
    const __day  = __wib_day(new Date(__now.getTime() - __i * 24 * 60 * 60 * 1000))
    const __hit  = __tally_by_day.get(__day)
    const __fail: Record<string, number> = {}
    for (const __series of __fail_series) __fail[__series.code] = __hit?.codes[__series.code] ?? 0
    __daily.push({ date: __day, success: __rollup.get(__day) ?? 0, failures: __fail })
  }

  const __executions_range = __daily.reduce((acc, point) => acc + point.success, 0)
  const __attempts         = __tally.ok + __tally.fail
  const __today_ok         = __tally_by_day.get(__today)?.ok ?? 0

  const __fail_codes: script_fail_row[] = Object.entries(__tally.codes)
    .map(([__code, __count]) => {
      const __label = fail_code_label(__code)
      return {
        code     : __label.code,
        label    : __label.label,
        hint     : __label.hint,
        count    : __count,
        share_pct: __tally.fail > 0 ? Math.round((__count / __tally.fail) * 1000) / 10 : 0,
      }
    })
    .sort((a, b) => b.count - a.count)

  const __executors = Object.entries(__tally.executors)
    .map(([__name, __count]) => ({ name: __name, count: __count }))
    .sort((a, b) => b.count - a.count)

  const __payload: script_analytics_response = {
    range_days: __days,
    totals    : {
      executions_today  : __today_ok,
      executions_range  : __executions_range,
      active_sessions   : __live.count,
      unique_users_range: __unique_users,
      ok_range          : __tally.ok,
      fail_range        : __tally.fail,
      success_rate_pct  : __attempts > 0 ? Math.round((__tally.ok / __attempts) * 1000) / 10 : null,
    },
    daily      : __daily,
    fail_series: __fail_series,
    fail_codes : __fail_codes,
    perf       : __build_perf(__beacons),
    executors  : __executors,
    accounts   : __build_accounts(__live_sessions, __profiles, __roblox, __live.count),
    kicks      : __build_kick_messages(__game_kicks, __place_icons),
  }

  await __script_analytics_cache.seed(__cache_id, __payload)

  return NextResponse.json(models.ok_response(__payload), { headers: hdrs })

}
// - how many failure codes get their own line on the trend chart. more than this and the chart stops - \\
// - being readable; the full breakdown lives in the failure table underneath it.                     - \\
const __max_fail_series = 3

// - hard cap on the Active Accounts page: live sessions, newest first. past this the block reports - \\
// - `truncated` and the card says it is showing a slice.                                           - \\
const __max_account_rows = 100

// - how many distinct Roblox ids get a name + headshot resolved per request. the lookup is cached for - \\
// - an hour inside the proxy, but an uncapped fan-out would still hammer Roblox on a cold cache.      - \\
const __max_roblox_lookups = 30

// - the leaderboard is "top N" by definition: only the most frequent kick messages are shown, the rest - \\
// - roll into `truncated`.                                                                             - \\
const __max_kick_messages = 10

/**
 * @description read one metadata field off a session as a trimmed string, or null.
 * @param {Record<string, unknown> | null} metadata
 * @param {string} field
 * @returns {string | null}
 */
function __meta_string(metadata: Record<string, unknown> | null, field: string): string | null {

  const __value = metadata?.[field]
  if (typeof __value !== 'string') return null
  const __trimmed = __value.trim()
  return __trimmed.length > 0 ? __trimmed : null

}

/**
 * @description shape the Active Accounts block from LIVE sessions only: identity per running session,
 *   with Discord details joined from the key row and Roblox name + headshot resolved through the cached
 *   proxy. no key material and no device/ip fields ever enter this block.
 * @param {session_live_row[]} sessions - live sessions, newest first.
 * @param {users_dal.user_profile_row[]} profiles - identities for those sessions' users.
 * @param {Map<string, { username: string; display_name: string; avatar_url: string }>} roblox - resolved Roblox identities.
 * @param {number} live_instances - true number of running sessions.
 * @returns {script_accounts_block}
 */
function __build_accounts(
  sessions      : session_live_row[],
  profiles      : users_dal.user_profile_row[],
  roblox        : Map<string, { username: string; display_name: string; avatar_url: string }>,
  live_instances: number,
): script_accounts_block {

  const __by_id = new Map(profiles.map(profile => [profile.id, profile]))

  const __rows: script_account_row[] = sessions.map(session => {
    const __profile = session.user_id ? __by_id.get(session.user_id) : undefined
    const __uid     = __meta_string(session.metadata, 'uid')
    const __roblox  = __uid ? roblox.get(__uid) : undefined
    return {
      session_id      : session.session_id,
      user_id         : session.user_id ?? null,
      discord_id      : __profile?.discord_id       ?? null,
      discord_username: __profile?.discord_username ?? null,
      discord_avatar  : __profile?.discord_avatar   ?? null,
      roblox_uid      : __uid,
      roblox_username : __roblox?.username   ?? null,
      // - only carry the display name when it actually differs; the table falls back to the username. - \\
      roblox_display  : __roblox && __roblox.display_name && __roblox.display_name !== __roblox.username
        ? __roblox.display_name
        : null,
      roblox_avatar   : __roblox?.avatar_url ?? null,
      executor        : session.bound_executor ?? __meta_string(session.metadata, 'executor'),
      started_at      : Number.isFinite(Date.parse(session.created_at))
        ? Math.floor(Date.parse(session.created_at) / 1000)
        : null,
    }
  })

  return {
    live_instances,
    rows     : __rows,
    truncated: live_instances > __rows.length,
  }

}

/**
 * @description rank the script's own game kicks by frequency, grouped by (place, message, error, origin)
 *   so the same message from different experiences stays separate. kicks arrive newest-first; the first
 *   occurrence of a group is the representative sample. a game icon is attached per place from the
 *   resolved thumbnails map. every kick here was reported by the loader over the heartbeat.
 * @param {exec_log.game_kick_entry[]} kicks - game kicks for this script + window (newest-first).
 * @param {Map<string, string>} icons - placeId -> game icon url.
 * @returns {script_kicks_block} - top rows by total (desc), capped at __max_kick_messages.
 */
function __build_kick_messages(
  kicks: exec_log.game_kick_entry[],
  icons: Map<string, string>,
): script_kicks_block {

  const __groups = new Map<string, { total: number; sample: exec_log.game_kick_entry }>()
  for (const __kick of kicks) {
    const __message = (typeof __kick.message === 'string' ? __kick.message.trim() : '') || 'Kicked'
    const __key     = `${__kick.place_id ?? ''}\u0000${__kick.error_code ?? ''}\u0000${__kick.kicked_by}\u0000${__message}`
    const __hit     = __groups.get(__key)
    if (__hit) __hit.total += 1
    else __groups.set(__key, { total: 1, sample: __kick })
  }

  const __sorted = [...__groups.values()].sort((a, b) => b.total - a.total)
  const __rows: script_kick_message_row[] = __sorted.slice(0, __max_kick_messages).map(__group => {
    const __sample  = __group.sample
    const __message = (typeof __sample.message === 'string' ? __sample.message.trim() : '') || 'Kicked'
    const __name    = (typeof __sample.place_name === 'string' ? __sample.place_name.trim() : '')
    const __code    = __sample.error_code ? __sample.error_code.trim() : ''
    return {
      place_id  : __sample.place_id,
      place_name: __name.length > 0 ? __name : (__sample.place_id != null ? `Place ${__sample.place_id}` : 'Unknown place'),
      place_icon: __sample.place_id != null ? icons.get(String(__sample.place_id)) ?? null : null,
      message   : __message,
      error_code: __code.length > 0 ? __code : null,
      kicked_by : __sample.kicked_by === 'client' ? 'client' : 'server',
      total     : __group.total,
    }
  })

  return { rows: __rows, truncated: __sorted.length > __rows.length }

}
