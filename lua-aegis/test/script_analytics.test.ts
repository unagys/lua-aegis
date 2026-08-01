import assert                      from 'node:assert/strict'
import test                        from 'node:test'
import { readFile }                from 'node:fs/promises'
import { fileURLToPath }           from 'node:url'
import { dirname, resolve }        from 'node:path'
import { percentiles, mean }       from '@/lib/percentiles'
import { fail_code_label }         from '@/lib/failure_labels'
import { clean_phases }            from '@/lib/loader_phases'

const __test_dir = dirname(fileURLToPath(import.meta.url))
const __root     = resolve(__test_dir, '..')

async function source(path: string): Promise<string> {
  return readFile(resolve(__root, path), 'utf8')
}

// !!! PERCENTILES !!! \\

test('percentiles refuse to describe fewer than two samples', () => {
  assert.equal(percentiles([]), null)
  assert.equal(percentiles([1.23]), null)
  assert.deepEqual(percentiles([2, 1]), { p50: 1, p95: 2 })
})

test('percentiles are nearest-rank and do not mutate the input', () => {
  const sample = [10, 1, 5, 3, 8]
  assert.deepEqual(percentiles(sample), { p50: 5, p95: 10 })
  assert.deepEqual(sample, [10, 1, 5, 3, 8])
  // - even count: p50 takes the lower middle rank (ceil(0.5 * 4) - 1 = index 1). - \\
  assert.deepEqual(percentiles([1, 2, 3, 4]), { p50: 2, p95: 4 })
})

test('mean is null for an empty sample and rounded to two decimals otherwise', () => {
  assert.equal(mean([]), null)
  assert.equal(mean([1, 2]), 1.5)
  assert.equal(mean([59.994, 60.004]), 60)
})

// !!! FAILURE LABELS !!! \\

test('every auth failure reason has an owner-facing label', async () => {
  const audit  = await source('core/logger/audit.ts')
  const block  = audit.slice(audit.indexOf('export type auth_failure_reason'))
  const union  = block.slice(0, block.indexOf('/**'))
  const codes  = [...union.matchAll(/\|\s*'([a-z_]+)'/g)].map(m => m[1])

  assert.ok(codes.length > 15, `expected the full reason union, parsed ${codes.length}`)
  for (const code of codes) {
    const row = fail_code_label(code)
    assert.notEqual(row.label, code, `${code} falls through to the raw code`)
    assert.ok(row.hint.length > 0, `${code} has no hint`)
  }
})

test('every tamper label reaching the exec log has an owner-facing label', async () => {
  const envelope = await source('controller/v9/_v9_envelope.ts')
  const block    = envelope.slice(envelope.indexOf('const __TAMPER_LABELS'))
  const labels   = [...block.slice(0, block.indexOf('}')).matchAll(/'([a-z_]+)'/g)].map(m => m[1])

  assert.ok(labels.length >= 6, `expected the tamper label map, parsed ${labels.length}`)
  for (const label of labels) {
    const row = fail_code_label(label)
    assert.notEqual(row.label, label, `tamper label ${label} falls through to the raw code`)
  }
})

test('an unmapped failure code is surfaced instead of hidden', () => {
  const row = fail_code_label('brand_new_reason')
  assert.equal(row.label, 'brand_new_reason')
  assert.ok(row.hint.length > 0)
})

// !!! PHASE VALIDATION !!! \\

test('phase maps keep only allowlisted labels with finite clamped values', () => {
  assert.equal(clean_phases(undefined), null)
  assert.equal(clean_phases({}), null)
  assert.equal(clean_phases({ evil_key: 12 }), null)
  assert.deepEqual(clean_phases({ bootstrap: 12.5, evil_key: 9 }), { bootstrap: 12.5 })
  assert.deepEqual(clean_phases({ auth: -5 }), { auth: 0 })
  assert.deepEqual(clean_phases({ auth: 10_000_000 }), { auth: 600000 })
  assert.equal(clean_phases({ auth: Number.NaN }), null)
  assert.equal(clean_phases({ auth: '250' as unknown as number }), null)
})

test('the phase allowlist matches the labels the loader actually stamps', async () => {
  const loader = await source('core/loader/loader.template.lua')
  const stamps = [...loader.matchAll(/__ts_boot\('([a-z_]+)'\)/g)].map(m => m[1])

  assert.ok(stamps.length > 0, 'loader stamps no phases')
  for (const label of stamps) {
    assert.deepEqual(clean_phases({ [label]: 1 }), { [label]: 1 }, `phase ${label} is rejected by the server`)
  }
})

// !!! PER-SCRIPT TALLY !!! \\

// - the reader itself is Redis-backed, so its contract is pinned at the source level: this test suite - \\
// - must stay hermetic (no live Redis / Supabase from a unit run).                                    - \\
test('the per-script tally reader gates on the uuid shape, clamps the window and degrades to empty', async () => {
  const src = await source('core/cache/exec_log.ts')
  const fn  = src.slice(src.indexOf('export async function read_script_tally_days'), src.indexOf('export async function read_script_tally('))

  assert.match(fn, /if \(!__auth_uuid_re\.test\(script_id\)\) return \[\]/)
  // - 45 days is the tally TTL; a wider window would read keys that have already expired. - \\
  assert.match(fn, /Math\.min\(Math\.max\(Math\.trunc\(days\), 1\), 45\)/)
  assert.match(fn, /__read_tally\(__day, `\$\{__bucket\}:exec`\)/)
  // - the summing reader must derive from the per-day series so totals and chart cannot disagree. - \\
  const sum = src.slice(src.indexOf('export async function read_script_tally('))
  assert.match(sum, /await read_script_tally_days\(script_id, days\)/)
})

test('per-script counters reuse the capped tally writer and the uuid gate', async () => {
  const src = await source('core/cache/exec_log.ts')
  const write = src.slice(src.indexOf('export function record('), src.indexOf('export function record_ok'))
  assert.match(write, /__auth_uuid_re\.test\(entry\.script_id\)/)
  // - the per-script buckets must go through __bump_script so they inherit the TTL, the field cap and - \\
  // - the bounded per-day script registry.                                                            - \\
  assert.match(write, /__bump_script\(__day, entry\.script_id\.toLowerCase\(\), __pairs\)/)
  assert.doesNotMatch(write, /from\('/)
})

test('an unverified script id cannot grow the tally key space without bound', async () => {
  const src = await source('core/cache/exec_log.ts')
  const fn  = src.slice(src.indexOf('function __bump_script'), src.indexOf('function __read_tally'))

  // - a script never seen today is admitted only while the registry has room, so a forged uuid cannot - \\
  // - mint keys forever (each would otherwise live for the 45-day tally TTL).                         - \\
  assert.match(fn, /sismember\(__registry, script_id\)/)
  assert.match(fn, /scard\(__registry\)\) >= __TALLY_SCRIPT_MAX/)
  assert.match(fn, /expire\(__registry, __TALLY_TTL_S\)/)
  assert.match(src, /const __TALLY_SCRIPT_MAX = 1000/)
})

// !!! ENDPOINT SHAPE + OPTIMISATION CONTRACTS !!! \\

test('script analytics never reads raw activity and always answers through the envelope', async () => {
  const ctrl = await source('controller/v3/projects/v3.script_analytics.controller.ts')

  // - the 24h activity table is the one source this endpoint may not touch (egress plan, phase 1). - \\
  assert.doesNotMatch(ctrl, /dal\/activity/)
  assert.doesNotMatch(ctrl, /from\('activity'\)/)

  assert.match(ctrl, /require_project_permission\(req, project_uuid, 'analytics_view'\)/)
  assert.match(ctrl, /script\.project_id !== access\.project\.id/)
  assert.match(ctrl, /__allowed_days\.has\(__days\)/)
  assert.match(ctrl, /make_endpoint_cache\('projects:script_analytics', 60\)/)
  assert.match(ctrl, /models\.ok_response\(__payload\)/)
  assert.doesNotMatch(ctrl, /success\s*:\s*true/)
})

test('the beacon read is capped, ordered deterministically and column-narrow', async () => {
  const dal = await source('core/database/dal/loader_debug_daily.ts')
  const fn  = dal.slice(dal.indexOf('export async function beacons_for_script'))

  assert.match(fn, /__script_row_cap/)
  assert.match(fn, /\.order\('day',\s*\{ ascending: true \}\)/)
  assert.match(fn, /\.order\('id',\s*\{ ascending: true \}\)/)
  assert.doesNotMatch(fn, /select\('\*'\)/)
  assert.match(dal, /const __script_row_cap = 5000/)
})

test('active-account rows and total come from one database snapshot', async () => {
  const ctrl = await source('controller/v3/projects/v3.script_analytics.controller.ts')
  const dal  = await source('core/database/dal/sessions.ts')
  const view = await source('components/dashboard/script_analytics_overview.tsx')

  assert.doesNotMatch(ctrl, /session_active_count_by_script/)
  assert.match(ctrl, /active_sessions\s+: __live\.count/)
  assert.match(ctrl, /__build_accounts\(__live_sessions, __profiles, __roblox, __live\.count\)/)

  const fn = dal.slice(dal.indexOf('export async function sessions_live_detail_by_script'))
  assert.match(fn, /select\('session_id, user_id, bound_executor, created_at, metadata', \{ count: 'exact' \}\)/)
  assert.match(fn, /rows\s+: \(data as session_live_row\[\] \| null\) \?\? \[\]/)
  assert.match(fn, /count: count \?\? 0/)

  assert.match(view, /label: 'Active Accounts',\s+value: \(totals\?\.active_sessions \?\? 0\)\.toLocaleString\(\)/)
  assert.doesNotMatch(view, /label: 'Active Accounts',\s+value: \(totals\?\.unique_users_range/)
})

test('script analytics lives on its own route, opened from the modal Manage tab', async () => {
  const modal = await source('app/(dashboard)/scripts/elements/script_detail_modal.tsx')
  const container = await source('app/(dashboard)/scripts/[script_uuid]/analytics/_container.tsx')
  const routed    = await source('app/(dashboard)/scripts/[script_uuid]/analytics/page.tsx')

  // - the modal keeps its two tabs and never pulls the chart engine into the /scripts bundle: it - \\
  // - navigates to the analytics route instead of rendering the panel.                            - \\
  assert.doesNotMatch(modal, /ScriptAnalyticsOverview/)
  assert.doesNotMatch(modal, /from '@\/components\/charts/)
  assert.match(modal, /useState<'overview' \| 'manage'>\('overview'\)/)
  // - the analytics route is nested under the script it belongs to, not a query param. - \\
  assert.match(modal, /router\.push\(`\/scripts\/\$\{script\.uuid\}\/analytics`\)/)
  assert.match(modal, /can_view_analytics && \(/)
  // - Clear executions stays in Manage, behind its own permission. - \\
  assert.match(modal, /can_clear_executions && \(/)

  // - the route is a thin wrapper over the container, which owns the fetch and the rendering. - \\
  assert.match(routed, /useParams<\{ script_uuid: string \}>\(\)/)
  assert.match(routed, /ScriptAnalyticsContainer script_uuid=\{uuid\}/)
  assert.match(container, /ScriptAnalyticsOverview/)
  assert.match(container, /analytics\?days=\$\{range\}/)
  // - a routed id that is not one of the account's scripts must not silently chart another script. - \\
  assert.match(container, /\.find\(option => option\.script_uuid === script_uuid\) \?\? null/)
  assert.doesNotMatch(container, /get\('script'\)/)
})

test('script analytics is not a permanent sidebar row, only a child while it is open', async () => {
  const hook = await source('lib/use_scripts_sub_nav.ts')
  const nav  = await source('lib/use_resolved_nav.ts')

  // - off the analytics route the hook must return null, so the Projects row stays a plain item and - \\
  // - the project list never shows an extra tab (mirrors useVersionsSubNav).                         - \\
  assert.match(hook, /if \(!__analytics_route\.test\(pathname\)\) return null/)
  // - only the nested per-script route counts; /scripts itself keeps a plain sidebar row. - \\
  assert.match(hook, /\^\\\/scripts\\\/\[\^\/\]\+\\\/analytics/)
  // - registered under the Projects parent, after the project-editor and version-history resolvers. - \\
  const scripts_entry = nav.slice(nav.indexOf("'/scripts': project_nav"), nav.indexOf("'/settings/profile'"))
  assert.match(scripts_entry, /scripts_nav/)
  assert.match(scripts_entry, /id    : 'script-analytics'/)
  assert.ok(scripts_entry.indexOf('versions_nav') < scripts_entry.indexOf('scripts_nav'))
})

test('the analytics view mirrors the overview dashboard layout', async () => {
  const view = await source('components/dashboard/script_analytics_overview.tsx')

  // - same grid rhythm and stat-card anatomy as components/dashboard/dashboard_overview.tsx. - \\
  assert.match(view, /grid grid-cols-2 xl:grid-cols-4 gap-3/)
  assert.match(view, /grid grid-cols-1 xl:grid-cols-3 gap-4/)
  assert.match(view, /xl:col-span-2/)
  assert.match(view, /text-\[2rem\] font-medium tracking-tight leading-none text-foreground/)
  assert.match(view, /const __pie_exec_colors = \['#3b82f6', '#06b6d4', '#f59e0b', '#8b5cf6', '#6b7280'\]/)

  // - every table scrolls horizontally on narrow screens via the heroui ScrollContainer, matching the - \\
  // - pattern the rest of the dashboard already uses (never a bare Table.Content or a raw overflow div). - \\
  const __content_tables = (view.match(/<Table\.Content /g) ?? []).length
  const __scroll_open    = (view.match(/<Table\.ScrollContainer>/g) ?? []).length
  const __scroll_close   = (view.match(/<\/Table\.ScrollContainer>/g) ?? []).length
  assert.ok(__content_tables > 0, 'the view renders no tables')
  assert.equal(__scroll_open, __content_tables, 'a table is missing its horizontal ScrollContainer')
  assert.equal(__scroll_close, __content_tables)
  assert.doesNotMatch(view, /className="overflow-x-auto"/)
})

test('the heading names the script it is about', async () => {
  const view      = await source('components/dashboard/script_analytics_overview.tsx')
  const container = await source('app/(dashboard)/scripts/[script_uuid]/analytics/_container.tsx')

  // - "<script name>'s Analytics", with a neutral fallback if the name is somehow blank. - \\
  assert.match(view, /script_name\.trim\(\)\.length > 0 \? script_name\.trim\(\) : 'Script'\}&apos;s Analytics/)
  assert.match(container, /script_name=\{selected\.script_name\}/)
})

test('loader internals never reach the owner-facing analytics surface', async () => {
  const models = await source('models/idx/analytics.models.ts')
  const ctrl   = await source('controller/v3/projects/v3.script_analytics.controller.ts')
  const view   = await source('components/dashboard/script_analytics_overview.tsx')

  // - loader timings and phase breakdowns are Lua Aegis internals: they may be stored and used to - \\
  // - derive the customer script's own startup, but must not be exposed per script.               - \\
  const block = models.slice(models.indexOf('export interface script_perf_block'))
  assert.doesNotMatch(block.slice(0, block.indexOf('}')), /loader_s|phases/)
  assert.doesNotMatch(ctrl, /loader_s\s*:\s*percentiles/)
  assert.doesNotMatch(ctrl, /phases\s*:\s*__phases/)
  assert.doesNotMatch(view, /Loader phases|loader_p50|perf\?\.loader_s/)

  // - the derivation still needs the raw loader timing server-side. - \\
  assert.match(ctrl, /row\.load_s - row\.loader_s/)
})

test('the trend chart plots successful runs against failure codes as lines', async () => {
  const view = await source('components/dashboard/script_analytics_overview.tsx')
  const ctrl = await source('controller/v3/projects/v3.script_analytics.controller.ts')

  assert.match(view, /from '@\/components\/charts\/line-chart'/)
  assert.doesNotMatch(view, /from '@\/components\/charts\/bar-chart'/)
  assert.match(view, /label: 'Successful runs'/)
  // - one line per chosen failure code, capped so the chart stays readable. - \\
  assert.match(ctrl, /const __max_fail_series = 3/)
  assert.match(ctrl, /\.slice\(0, __max_fail_series\)/)
})

test('the accounts table lists only live sessions and leaks no credentials', async () => {
  const users_dal    = await source('core/database/dal/users.ts')
  const sessions_dal = await source('core/database/dal/sessions.ts')
  const ctrl         = await source('controller/v3/projects/v3.script_analytics.controller.ts')
  const view         = await source('components/dashboard/script_analytics_overview.tsx')
  const models       = await source('models/idx/analytics.models.ts')

  // - rows come from live sessions, never from a users-table read by last_seen (that would also list - \\
  // - people who stopped playing hours ago).                                                          - \\
  const live = sessions_dal.slice(sessions_dal.indexOf('export async function sessions_live_detail_by_script'))
  assert.match(live, /\.eq\('started',   true\)/)
  assert.match(live, /\.gt\('expires_at', __now\)/)
  assert.match(live, /\.limit\(limit\)/)
  assert.match(ctrl, /sessions_live_detail_by_script\(script_uuid, __max_account_rows\)/)
  assert.doesNotMatch(ctrl, /users_accounts_by_script/)

  // - identity select stays narrow: no key, fingerprint, ip hash or unban token. - \\
  const cols = users_dal.slice(users_dal.indexOf('const __profile_cols'), users_dal.indexOf('export interface user_profile_row'))
  assert.doesNotMatch(cols, /user_key|fingerprint|ip_hash|unban_token|banned_ip_hash/)
  const row_shape = models.slice(models.indexOf('export interface script_account_row'))
  assert.doesNotMatch(row_shape.slice(0, row_shape.indexOf('}')), /key_prefix|user_key|status/)

  // - both filters exist; Discord collapses parallel sessions, Roblox lists one row per session. - \\
  assert.match(view, /Tabs\.Tab id="discord"/)
  assert.match(view, /Tabs\.Tab id="roblox"/)
  assert.match(view, /if \(__hit\) __hit\.instances \+= 1/)
  // - avatars come from the shared Discord avatar component, and a Roblox headshot must not enter - \\
  // - its refetch queue.                                                                          - \\
  assert.match(view, /DiscordAvatarImage/)
  assert.match(view, /src       =\{row\.roblox_avatar \?\? undefined\}\n\s+discord_id=\{null\}/)
  // - per-row detail menu, and no columns the user asked to drop. - \\
  assert.match(view, /AccountRowActions/)
  assert.doesNotMatch(view, /Table\.Column id="executions"/)
  assert.doesNotMatch(view, /Table\.Column id="status"/)
  assert.doesNotMatch(view, /Table\.Column id="key"/)
})

test('a Roblox account reads as display name over username, and falls back cleanly', async () => {
  const ctrl = await source('controller/v3/projects/v3.script_analytics.controller.ts')
  const view = await source('components/dashboard/script_analytics_overview.tsx')

  // - the display name is only carried when it differs, so the view can treat null as "no display name". - \\
  assert.match(ctrl, /__roblox\.display_name !== __roblox\.username/)
  assert.match(view, /row\.roblox_display \?\? row\.roblox_username \?\?/)
  assert.match(view, /row\.roblox_display && row\.roblox_username && \(/)
})

test('the top kick messages come from heartbeat-reported game kicks, ranked and place-resolved', async () => {
  const ctrl   = await source('controller/v3/projects/v3.script_analytics.controller.ts')
  const models = await source('models/idx/analytics.models.ts')
  const view   = await source('components/dashboard/script_analytics_overview.tsx')

  // - the source is the game-kick list the heartbeat feeds, scoped to THIS script + window; the old   - \\
  // - loader-kick source is gone.                                                                     - \\
  assert.match(ctrl, /exec_log\.read_game_kicks\(script_uuid, __days\)/)
  assert.doesNotMatch(ctrl, /read_loader_kicks|is_lua_aegis_fail_code/)

  // - distinct places get a game icon resolved best-effort through the shared thumbnails proxy. - \\
  assert.match(ctrl, /fetch_game_icons\(__kick_place_ids\)/)

  // - it is a top-N leaderboard grouped by (place, error, origin, message), capped at ten. - \\
  assert.match(ctrl, /const __max_kick_messages = 10/)
  assert.match(ctrl, /__build_kick_messages\(__game_kicks, __place_icons\)/)
  const build = ctrl.slice(ctrl.indexOf('function __build_kick_messages'))
  const build_body = build.slice(0, build.indexOf('\n}'))
  assert.match(build_body, /new Map<string, \{ total: number; sample:/)
  assert.match(build_body, /\.sort\(\(a, b\) => b\.total - a\.total\)/)
  assert.match(build_body, /\.slice\(0, __max_kick_messages\)/)
  // - a row carries a place (+ icon) and origin, never a raw hwid / ip / session hash. - \\
  assert.match(build_body, /place_id\s*:/)
  assert.match(build_body, /place_icon\s*:\s*.*icons\.get/)
  assert.match(build_body, /kicked_by\s*:/)
  assert.doesNotMatch(build_body, /hwid_hash|ip_hash|session_id|key_prefix/)

  // - INGESTION: the heartbeat carries optional game kicks and records each, bounded + sanitised. - \\
  const hb = await source('controller/v9/v9.heartbeat.controller.ts')
  assert.match(hb, /k\s*\?:\s*Array<\{/)
  assert.match(hb, /parsed\.body\.k\.slice\(0, __max_kicks_per_beat\)/)
  assert.match(hb, /exec_log\.record_game_kick\(__raw_session\.script_id/)
  assert.match(hb, /const __max_kicks_per_beat = 10/)

  // - STORAGE: the game-kick log is uuid-gated, length-caps the client message, and is bounded + TTL'd. - \\
  const log   = await source('core/cache/exec_log.ts')
  const store = log.slice(log.indexOf('export function record_game_kick'))
  assert.match(store, /__auth_uuid_re\.test\(script_id\)/)
  assert.match(store, /\.slice\(0, __GKICK_MSG_MAX\)/)
  assert.match(store, /ltrim\(__key, 0, __GKICK_CAP - 1\)/)
  assert.match(store, /expire\(__key, __GKICK_TTL_S\)/)
  const read = log.slice(log.indexOf('export async function read_game_kicks'))
  assert.match(read, /__auth_uuid_re\.test\(script_id\)/)
  assert.match(read, /__e\.ts >= __since/)

  // - the model is a Place-first leaderboard row: no Roblox account, no raw hash. - \\
  const row_shape = models.slice(models.indexOf('export interface script_kick_message_row'))
  const row_body  = row_shape.slice(0, row_shape.indexOf('}'))
  for (const field of ['place_id', 'place_name', 'place_icon', 'message', 'error_code', 'kicked_by', 'total']) {
    assert.match(row_body, new RegExp(`\\b${field}\\b`), `script_kick_message_row is missing ${field}`)
  }
  assert.doesNotMatch(row_body, /roblox|hwid|ip_hash|session_id|key_prefix/)

  // - the view shows Place / Message / Error code / Kicked by / Total; the old Roblox-account column - \\
  // - and the Lua-Aegis columns (Title / Description / Code / Detail) are gone.                       - \\
  const table = view.slice(view.indexOf('aria-label="Top kick messages"'))
  assert.match(table, /Table\.Column id="place" isRowHeader>Place/)
  assert.match(table, /Table\.Column id="message">Message/)
  assert.match(table, /Table\.Column id="error">Error code/)
  assert.match(table, /Table\.Column id="origin">Kicked by/)
  assert.match(table, /Table\.Column id="total">Total/)
  assert.match(table, /row\.place_name/)
  assert.match(table, /row\.kicked_by === 'server'/)
  assert.doesNotMatch(table, /id="roblox"|id="description"|id="detail"|row\.roblox_/)
})

test('chart tooltips follow the app surface tokens, not a hardcoded palette', async () => {
  const css    = await source('app/styles/charts.style.css')
  const box    = await source('components/charts/tooltip/tooltip-box.tsx')
  const ticker = await source('components/charts/tooltip/date-ticker.tsx')

  // - tooltip surface derives from the same overlay/separator tokens as modals and dropdowns. - \\
  assert.match(css, /--chart-tooltip-background: color-mix\(in oklab, var\(--overlay\) 92%, transparent\)/)
  assert.match(css, /--chart-tooltip-border    : var\(--separator\)/)
  assert.doesNotMatch(css, /#16181d/)
  // - radius matches the card / dropdown language instead of the engine default. - \\
  assert.match(box, /rounded-2xl border border-chart-tooltip-border bg-chart-tooltip-background/)
  // - the date pill was hardcoded zinc, which inverted to a light chip on our dark surface. - \\
  assert.doesNotMatch(ticker, /zinc-/)
  assert.match(ticker, /bg-chart-tooltip-background/)
})

// !!! MIGRATION CONTRACT !!! \\

test('migration 132 is additive and declares every column the DAL writes', async () => {
  const sql = await source('core/database/migrations/132_loader_debug_perf_split.sql')

  for (const column of ['loader_s', 'fps_post_min', 'fps_post_avg', 'phases']) {
    assert.ok(
      sql.includes(`add column if not exists ${column}`),
      `migration 132 does not add ${column}`,
    )
  }
  assert.match(sql, /create index if not exists loader_debug_daily_script_day_idx/)
  assert.match(sql, /create index if not exists idx_users_script_last_seen/)

  const statements = sql.replace(/--.*$/gm, '')
  assert.doesNotMatch(statements, /\bdrop\b/i)
  assert.doesNotMatch(statements, /\bdelete\b/i)
  assert.doesNotMatch(statements, /\btruncate\b/i)
})

// !!! LOADER TELEMETRY CONTRACT !!! \\

test('the loader samples FPS in two windows and queues telemetry for an existing heartbeat', async () => {
  const loader = await source('core/loader/loader.template.lua')

  // - pre window closes at handoff; eligible sessions continue into the post window. - \\
  assert.match(loader, /__d\.phase = 'post'/)
  assert.match(loader, /fps_post_min = nil, fps_post_sum = 0, fps_post_n = 0/)
  // - non-eligible sessions must stop sampling as soon as /init answers. - \\
  assert.match(loader, /if not lua_aegis\.__dbg\.on then lua_aegis\.__dbg\.done = true end/)
  // - both windows travel in the beacon body. - \\
  assert.match(loader, /fps_post_min = __fps_pmin/)
  assert.match(loader, /fps_post_avg = __fps_pavg/)
  // - load_s must be stamped before the bounded wait, or the wait lands inside the measurement. - \\
  const send = loader.slice(loader.indexOf('lua_aegis.__dbg_send = function'))
  assert.ok(send.indexOf('local __load_s = tick()') < send.indexOf('__wait(0.1)'))
  // - the post-handoff collector may only queue a snapshot; it must not start a standalone native POST. - \\
  const collector = send.slice(0, send.indexOf('lua_aegis.http.request_timed = function'))
  assert.match(collector, /__d\.pending = \{/)
  assert.doesNotMatch(collector, /lua_aegis\.http_request\(\{|\/api\/v9\/dbg/)
  // - both heartbeat transports consume the same pending snapshot without another network loop. - \\
  assert.match(loader, /type\s*=\s*'debug'/)
  assert.match(loader, /d\s*=\s*__debug_snapshot/)
  assert.match(loader, /snapshot delivered through WebSocket heartbeat/)
  assert.match(loader, /snapshot delivered through HTTP heartbeat/)
  assert.doesNotMatch(loader, /collectgarbage\s*,\s*'collect'/)
})

test('the dbg endpoint persists the perf split it used to drop', async () => {
  const ctrl = await source('controller/v9/v9.dbg.controller.ts')
  const call = ctrl.slice(ctrl.indexOf('record_debug_beacon({'))

  assert.match(call, /loader_s    : __loader_s/)
  assert.match(call, /fps_post_min: __fps_post_min/)
  assert.match(call, /fps_post_avg: __fps_post_avg/)
  assert.match(call, /phases      : __phases/)
})

test('outdated loader kicks are attributed to the script they targeted', async () => {
  const ctrl = await source('controller/v9/v9.auth_init.controller.ts')
  const hoist = ctrl.indexOf("if (__auth_uuid_re.test(__claimed_script)) __exec_ctx.script_id = __claimed_script")
  const gate  = ctrl.indexOf("v9.v9_user_kick('outdated_loader'")

  assert.ok(hoist > 0, 'script attribution was not hoisted')
  assert.ok(hoist < gate, 'attribution must happen before the loader version gate')
})
