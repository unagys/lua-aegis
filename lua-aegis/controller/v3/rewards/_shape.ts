import type { reward_row,
              reward_checkpoint_row,
              reward_click_row,
              reward_provider_credential_row,
              reward_blacklist_row }       from '@/models/db'
import type { reward_item_api,
              reward_checkpoint,
              reward_settings,
              reward_chart_day,
              reward_analytics,
              reward_credential_api,
              reward_blacklist_entry_api } from '@/models/idx/rewards.models'
import type { reward_region_stat,
              reward_pie_stat }            from '@/models/idx/analytics.models'

// - shaping helpers — convert DB row types (column suffixes _s, _ceiling, etc.) into the - \\
// - reward_item_api / reward_analytics shapes the dashboard expects. shared between the   - \\
// - read-side GET controller and the CRUD controller's PUT response.                       - \\

/**
 * @description map a reward_row (DB) onto the reward_settings (API) struct
 * @param {reward_row} r
 * @returns {reward_settings}
 */
export function shape_reward_settings(r: reward_row): reward_settings {

  return {
    reward_duration       : r.reward_duration_s,
    allow_extend          : r.allow_extend,
    max_keys              : r.max_keys_per_day,
    max_hours             : r.max_hours_ceiling,
    allow_forget          : r.allow_forget,
    block_vpn             : r.block_vpn,
    block_incognito       : r.block_incognito,
    block_adblock         : r.block_adblock ?? true,                  // - ?? true: default-on; tolerate rows read before migration 113 backfills - \\
    require_dc_oauth2     : r.require_dc_oauth2,
    require_discord_server: r.require_discord_server,
    require_server_tag    : r.require_server_tag,
    discord_server_id     : r.discord_server_id,
    discord_server_invite : r.discord_server_invite,
    fingerprinting        : r.fingerprinting,
    blocked_browsers      : r.blocked_browsers,
    blocked_countries     : r.blocked_countries,
    cooldown              : r.cooldown_s,
  }

}

/**
 * @description map a reward_checkpoint_row (DB) onto the reward_checkpoint (API) struct.
 *   stats are sourced from the `reward_checkpoint_stats` RPC (see migration 068) and passed in
 *   per-checkpoint; missing/RPC-errored entries default to zero (preserves Phase 1 fallback).
 * @param {reward_checkpoint_row} c
 * @param {object?}               stats - optional { completed, canceled, avg_time_s } for this cp
 * @returns {reward_checkpoint}
 */
export function shape_checkpoint(
  c     : reward_checkpoint_row,
  stats?: { completed: number; canceled: number; avg_time_s: number },
): reward_checkpoint {

  return {
    uuid        : c.id,
    name        : c.name,
    finish_token: c.finish_token,
    url         : c.url,
    provider    : c.provider,
    // - settings.token surfaces the provider-side token (e.g. Linkvertise anti_bypass_token). - \\
    // - empty string when the owner hasn't entered one yet — UI treats falsy as unset.         - \\
    // - settings.flags surfaces per-provider sub-flags (e.g. Lootlabs lootlabs_advanced).      - \\
    settings    : {
      token      : c.provider_token ?? '',
      anti_bypass: c.anti_bypass,
      flags      : c.provider_flags ?? {},
    },
    stats       : {
      completed: stats?.completed  ?? 0,
      canceled : stats?.canceled   ?? 0,
      avg_time : stats?.avg_time_s ?? 0,
    },
  }

}

/**
 * @description assemble a reward_item_api for the dashboard list endpoint. caller is responsible
 *   for fetching per-checkpoint stats via checkpoint_stats_by_reward() and passing the Map here;
 *   if absent, stats default to zero (Phase 1 fallback for legacy callers).
 * @param {reward_row}                    r
 * @param {reward_checkpoint_row[]}       cps
 * @param {{ uuid: string; name: string }} project
 * @param {Map?}                          cp_stats - checkpoint_id → { completed, canceled, avg_time_s }
 * @returns {reward_item_api}
 */
export function shape_reward_item(
  r       : reward_row,
  cps     : reward_checkpoint_row[],
  project : { uuid: string; name: string },
  cp_stats?: Map<string, { completed: number; canceled: number; avg_time_s: number }>,
): reward_item_api {

  return {
    uuid          : r.id,
    name          : r.name,
    link          : r.link,
    active        : r.active,
    start_token   : r.start_token,
    settings      : shape_reward_settings(r),
    target_project: project,
    checkpoints   : cps.map(c => shape_checkpoint(c, cp_stats?.get(c.id))),
  }

}

/**
 * @description shape a credential row for the admin API. config is returned as-is —
 *   it carries provider-specific values like anti_bypass_token / api_key that the owner
 *   needs visible in the UI. all admin endpoints already require JWT cookie auth.
 * @param {reward_provider_credential_row} c
 * @returns {reward_credential_api}
 */
export function shape_credential(c: reward_provider_credential_row): reward_credential_api {

  return {
    uuid      : c.id,
    provider  : c.provider,
    label     : c.label,
    config    : c.config,
    is_active : c.is_active,
    created_at: c.created_at,
  }

}

/**
 * @description shape a blacklist row for the admin API
 * @param {reward_blacklist_row} b
 * @returns {reward_blacklist_entry_api}
 */
export function shape_blacklist_entry(b: reward_blacklist_row): reward_blacklist_entry_api {

  return {
    uuid      : b.id,
    kind      : b.kind,
    value     : b.value,
    reason    : b.reason,
    expires_at: b.expires_at,
    created_at: b.created_at,
  }

}

// !!! LIVE ANALYTICS (Phase 1; v1.1 swaps for a nightly rollup) !!! \\

/**
 * @description aggregate a window of reward_clicks into the reward_analytics shape consumed
 *   by the dashboard charts. while reward_analytics_daily is deferred to v1.1 this reads
 *   live from reward_clicks; safe at small scale and stays accurate up to "right now".
 * @param {reward_click_row[]} clicks
 * @returns {reward_analytics}
 */
// - "abandoned" cutoff: in_progress clicks older than this are counted as canceled in   - \\
// - the live analytics. matches Luarmor's published 70-minute completion SLA. we don't    - \\
// - write reward_clicks.status='abandoned' here (that's a v1.1 janitor) — the count is     - \\
// - purely read-side, derived live from started_at.                                         - \\
const __stale_ms = 70 * 60 * 1000

export function shape_live_analytics(clicks: reward_click_row[]): reward_analytics {

  // - registered_visitor = UNIQUE identities, not row count. dedup by COALESCE(discord_user_id, - \\
  // - visitor_id, ip_hash) so the same person clicking START 5 times counts as 1 visitor. without - \\
  // - this dedup the metric inflates with every retry / refresh / spam click.                     - \\
  const registered_set = new Set<string>()
  let total_completed  = 0
  let canceled         = 0
  let blacklisted      = 0

  const per_day  = new Map<string, { finished: number; canceled: number }>()
  const region   = new Map<string, number>()
  const tab      = new Map<string, number>()
  const vpn      = new Map<string, number>()
  const browser  = new Map<string, number>()
  const now_ms   = Date.now()

  for (const c of clicks) {

    // - treat in_progress clicks older than 70min as effectively canceled for the metric. - \\
    // - the row itself stays in_progress until a future janitor cleans it up.              - \\
    const is_stale_in_progress = c.status === 'in_progress'
                              && now_ms - new Date(c.started_at).getTime() > __stale_ms

    // - status counters - \\
    if (c.status !== 'blocked') {
      // - identity preference: Discord ID > visitor fingerprint > IP hash. fall back to row id  - \\
      // - when all three are null (legacy rows / fully anonymous flows) so we don't collapse      - \\
      // - separate visitors into one "null" bucket.                                                - \\
      const identity = c.discord_user_id ?? c.visitor_id ?? c.ip_hash ?? c.id
      registered_set.add(identity)
    }
    if (c.status === 'completed') total_completed += 1
    if (c.status === 'abandoned' || is_stale_in_progress) canceled += 1
    if (c.status === 'blocked')   blacklisted     += 1

    // - daily chart - \\
    const day_iso = c.started_at.slice(0, 10)
    const slot = per_day.get(day_iso) ?? { finished: 0, canceled: 0 }
    if (c.status === 'completed') slot.finished += 1
    if (c.status === 'abandoned' || is_stale_in_progress) slot.canceled += 1
    per_day.set(day_iso, slot)

    // - region / tab / vpn / browser pies - \\
    if (c.country_code) region.set(c.country_code, (region.get(c.country_code) ?? 0) + 1)

    const tab_name = (c.device_tab_type ?? 'Unknown')
      .replace(/^./, ch => ch.toUpperCase())
    tab.set(tab_name, (tab.get(tab_name) ?? 0) + 1)

    const vpn_name = c.vpn_flagged ? 'VPN/Proxy' : 'Clean'
    vpn.set(vpn_name, (vpn.get(vpn_name) ?? 0) + 1)

    if (c.browser) browser.set(c.browser, (browser.get(c.browser) ?? 0) + 1)

  }

  const chart_activity: reward_chart_day[] = Array.from(per_day.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, slot]) => ({ date, finished: slot.finished, canceled: slot.canceled }))

  const top_region: reward_region_stat[] = Array.from(region.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([code, count]) => ({ region: code, count }))

  const to_pie = (m: Map<string, number>): reward_pie_stat[] =>
    Array.from(m.entries()).map(([name, value]) => ({ name, value }))

  return {
    registered_visitor: registered_set.size,
    total_completed,
    canceled,
    blacklisted,
    chart_activity,
    top_region,
    tab_type   : to_pie(tab),
    vpn_status : to_pie(vpn),
    top_browser: to_pie(browser),
  }

}

/**
 * @description blend rollup rows (historical) with live "today" clicks to produce a
 *   reward_analytics. rollup is run by the nightly cron at 00:15 UTC, so today's row is
 *   never present — we always compute today live and concatenate.
 * @param {import('@core/database/dal/reward_analytics').reward_analytics_daily_row[]} rollup_rows
 * @param {reward_click_row[]} live_today_clicks
 * @returns {reward_analytics}
 */
export function blend_analytics(
  rollup_rows      : Array<{
    date              : string
    registered_visitor: number
    total_completed   : number
    canceled          : number
    blacklisted       : number
    top_regions      ?: { region: string; count: number }[] | null
    tab_type         ?: { name: string;   value: number }[] | null
    vpn_status       ?: { name: string;   value: number }[] | null
    top_browser      ?: { name: string;   value: number }[] | null
  }>,
  live_today_clicks: reward_click_row[],
): reward_analytics {

  // - run the same live-shape over today's clicks for stats + today's chart bar - \\
  const today_live = shape_live_analytics(live_today_clicks)

  // - cumulative counters across historical + today - \\
  const sum_field = (key: 'registered_visitor' | 'total_completed' | 'canceled' | 'blacklisted'): number =>
    rollup_rows.reduce((acc, r) => acc + (r[key] ?? 0), 0) + today_live[key]

  // - merge pie maps from historical + today by name - \\
  const merge_pies = (key: 'tab_type' | 'vpn_status' | 'top_browser'): reward_pie_stat[] => {
    const m = new Map<string, number>()
    for (const r of rollup_rows) {
      for (const e of (r[key] ?? [])) m.set(e.name, (m.get(e.name) ?? 0) + e.value)
    }
    for (const e of today_live[key])    m.set(e.name, (m.get(e.name) ?? 0) + e.value)
    return Array.from(m.entries()).map(([name, value]) => ({ name, value }))
  }

  // - region map — note the regional shape uses {region, count} not {name, value} - \\
  const region_map = new Map<string, number>()
  for (const r of rollup_rows) {
    for (const e of (r.top_regions ?? [])) region_map.set(e.region, (region_map.get(e.region) ?? 0) + e.count)
  }
  for (const e of today_live.top_region) region_map.set(e.region, (region_map.get(e.region) ?? 0) + e.count)
  const top_region: reward_region_stat[] = Array.from(region_map.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([region, count]) => ({ region, count }))

  // - daily chart: one entry per date in the rollup window, plus today's live entry. - \\
  const today_iso  = new Date().toISOString().slice(0, 10)
  const chart_activity: reward_chart_day[] = [
    ...rollup_rows.map(r => ({
      date    : r.date,
      finished: r.total_completed,
      canceled: r.canceled,
    })),
    ...today_live.chart_activity.filter(d => d.date === today_iso),
  ]

  return {
    registered_visitor: sum_field('registered_visitor'),
    total_completed   : sum_field('total_completed'),
    canceled          : sum_field('canceled'),
    blacklisted       : sum_field('blacklisted'),
    chart_activity,
    top_region,
    tab_type    : merge_pies('tab_type'),
    vpn_status  : merge_pies('vpn_status'),
    top_browser : merge_pies('top_browser'),
  }

}

/**
 * @description empty analytics — returned when an owner has zero rewards (avoids `null`)
 * @returns {reward_analytics}
 */
export function empty_analytics(): reward_analytics {

  return {
    registered_visitor: 0,
    total_completed   : 0,
    canceled          : 0,
    blacklisted       : 0,
    chart_activity    : [],
    top_region        : [],
    tab_type          : [],
    vpn_status        : [],
    top_browser       : [],
  }

}
