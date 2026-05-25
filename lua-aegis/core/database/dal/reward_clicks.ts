import { get_supabase }                                 from '@core/database/supabase'
import type { reward_click_row, reward_click_status }   from '@/models/db'

// - reward_clicks DAL — one row per visitor session. status transitions:    - \\
// -   in_progress → completed (key issued)                                  - \\
// -   in_progress → abandoned (no callback within ~30min; janitor task)     - \\
// -   in_progress → blocked   (anti-bypass / blacklist rejected the visit)  - \\

export type { reward_click_row, reward_click_status }

// !!! READS !!! \\

/**
 * @description fetch a click by its 32-hex click_token — primary lookup on every step
 * @param {string} click_token
 * @returns {Promise<reward_click_row | null>}
 */
export async function click_by_token(click_token: string): Promise<reward_click_row | null> {

  const { data, error } = await get_supabase()
    .from('reward_clicks')
    .select('*')
    .eq('click_token', click_token)
    .maybeSingle()

  if (error) throw error
  return (data as reward_click_row | null) ?? null

}

/**
 * @description count completed clicks (lifetime) for a reward, optionally scoped to a single
 *   visitor identity. when `ident` is supplied, the count is "how many keys has THIS visitor
 *   EVER claimed for this reward" — that's what `max_keys_per_day` enforces despite the legacy
 *   column name. without `ident` the count is reward-wide global. identity preference:
 *   discord_id > visitor_id > ip_hash. only the highest-priority non-null key is used as the
 *   filter so the count doesn't accidentally union unrelated visitors.
 * @param {string}  reward_id
 * @param {object?} ident   optional identity filter
 * @returns {Promise<number>}
 */
export async function click_count_completed_today(
  reward_id: string,
  ident   ?: { discord_id?: string | null; visitor_id?: string | null; ip_hash?: string | null },
): Promise<number> {

  let query = get_supabase()
    .from('reward_clicks')
    .select('id', { count: 'exact', head: true })
    .eq('reward_id', reward_id)
    .eq('status',    'completed')

  if (ident) {
    if      (ident.discord_id) query = query.eq('discord_user_id', ident.discord_id)
    else if (ident.visitor_id) query = query.eq('visitor_id',      ident.visitor_id)
    else if (ident.ip_hash)    query = query.eq('ip_hash',         ident.ip_hash)
    // - fully anonymous (no identity) → fall through to reward-wide count. acceptable since the - \\
    // - per-visitor cap can't be enforced without an identity anyway.                              - \\
  }

  const { count, error } = await query
  if (error) throw error
  return count ?? 0

}

/**
 * @description count visitor entries (any reward_clicks row) within the current UTC month, scoped
 *   to all rewards owned by `owner_id`. used by the registered_visitors plan cap gate at /start.
 *   joins reward_clicks → rewards.owner_id via PostgREST inner join. uses `started_at` as the
 *   timestamp source since /start is when a new click row gets inserted (matches dashboard's
 *   `charts.stats.registered` aggregation window).
 * @param {string} owner_id
 * @returns {Promise<number>}
 */
export async function clicks_count_this_month_by_owner(owner_id: string): Promise<number> {

  // - first day of current UTC month, ISO. Postgres compares timestamptz directly against this. - \\
  const __now      = new Date()
  const __month_start = new Date(Date.UTC(__now.getUTCFullYear(), __now.getUTCMonth(), 1)).toISOString()

  const { count, error } = await get_supabase()
    .from('reward_clicks')
    .select('id, rewards!inner(owner_id)', { count: 'exact', head: true })
    .eq('rewards.owner_id', owner_id)
    .gte('started_at',     __month_start)

  if (error) throw error
  return count ?? 0

}

/**
 * @description check whether a visitor has a recent COMPLETED click within the cooldown window.
 *   only `status='completed'` counts — abandoned / blocked / in_progress attempts must not lock
 *   the visitor out, otherwise cancelling the flow once burns the cooldown for hours.
 *   matches on whichever identity signal is non-null (visitor_id OR ip_hash) and prefers the
 *   row's `finished_at` (the moment the key was actually issued) over `started_at`.
 * @param {string}  reward_id
 * @param {object}  ident
 * @param {string?} ident.visitor_id
 * @param {string?} ident.ip_hash
 * @param {number}  cooldown_s
 * @returns {Promise<reward_click_row | null>} the offending click, or null if no recent completion
 */
export async function click_within_cooldown(

  reward_id : string,
  ident     : { visitor_id?: string | null; ip_hash?: string | null },
  cooldown_s: number,

): Promise<reward_click_row | null> {

  if (cooldown_s <= 0)                          return null
  if (!ident.visitor_id && !ident.ip_hash)      return null

  const cutoff_iso = new Date(Date.now() - cooldown_s * 1000).toISOString()
  let query = get_supabase()
    .from('reward_clicks')
    .select('*')
    .eq('reward_id', reward_id)
    .eq('status',    'completed')           // - only completed claims count toward cooldown - \\
    .gte('finished_at', cutoff_iso)
    .order('finished_at', { ascending: false })
    .limit(1)

  // - prefer visitor_id match when available; fall back to ip_hash - \\
  if (ident.visitor_id) query = query.eq('visitor_id', ident.visitor_id)
  else                  query = query.eq('ip_hash',    ident.ip_hash as string)

  const { data, error } = await query.maybeSingle()
  if (error) throw error
  return (data as reward_click_row | null) ?? null

}

// !!! WRITES !!! \\

/**
 * @description insert a new in-progress click row at /start
 * @param {Omit<reward_click_row, 'id' | 'started_at' | 'finished_at' | 'abandoned_at' | 'status' | 'vpn_flagged'> & { status?: reward_click_status; vpn_flagged?: boolean }} row
 * @returns {Promise<reward_click_row>}
 */
export async function click_insert(
  row: Omit<reward_click_row,
        'id' | 'started_at' | 'finished_at' | 'abandoned_at' | 'status' | 'vpn_flagged'>
      & { status?: reward_click_status; vpn_flagged?: boolean },
): Promise<reward_click_row> {

  const { data, error } = await get_supabase()
    .from('reward_clicks')
    .insert({
      ...row,
      status     : row.status      ?? 'in_progress',
      vpn_flagged: row.vpn_flagged ?? false,
    })
    .select()
    .single()

  if (error) throw error
  return data as reward_click_row

}

/**
 * @description count DISTINCT visitor_ids observed for a (reward_id, hw_hash) pair within the
 *   given window. The canonical incognito-cycling tell: same physical device (stable hw_hash)
 *   producing multiple visitor_ids in a short window because Chrome 147+ canvas/webgl noise
 *   re-salts per session. A count of 1 is the new-fingerprint baseline (could be first visit
 *   OR returning normal user); count ≥ 2 means the SAME device cycled through ≥ 2 distinct
 *   fingerprint outputs in the window — almost always incognito session rotation, agressive
 *   privacy mode (Brave shields), or a fingerprint-bypass tool.
 *
 *   Excludes the current click from the count by allowing the caller to pass the in-flight
 *   visitor_id; rows with that visitor_id don't count toward variance because they're "us".
 *
 *   Indexed by migration 070: (reward_id, hw_hash, started_at desc). Cheap query.
 * @param {string} reward_id
 * @param {string} hw_hash       32-hex hardware-stable hash from compute_fingerprint
 * @param {number} window_seconds   look-back window from now
 * @param {string?} exclude_visitor_id   optional · don't count rows with this visitor_id
 * @returns {Promise<number>}    count of distinct visitor_ids in the window for this hw_hash
 */
export async function click_visitor_variance_for_hw_hash(
  reward_id        : string,
  hw_hash          : string,
  window_seconds   : number,
  exclude_visitor_id?: string | null,
): Promise<number> {

  const cutoff_iso = new Date(Date.now() - window_seconds * 1000).toISOString()

  // - supabase-js can't express SELECT DISTINCT directly; fetch the matching visitor_ids and dedupe   - \\
  // - in-process. window is short (1 h) + indexed, so this scans tens to hundreds of rows max.        - \\
  let q = get_supabase()
    .from('reward_clicks')
    .select('visitor_id')
    .eq('reward_id', reward_id)
    .eq('hw_hash',   hw_hash)
    .gte('started_at', cutoff_iso)
    .not('visitor_id', 'is', null)

  if (exclude_visitor_id) {
    q = q.neq('visitor_id', exclude_visitor_id)
  }

  const { data, error } = await q
  if (error) throw error
  const rows = (data ?? []) as { visitor_id: string | null }[]
  const set  = new Set<string>()
  for (const r of rows) {
    if (r.visitor_id) set.add(r.visitor_id)
  }
  return set.size

}

/**
 * @description bulk mark stale in_progress clicks as abandoned. caller (the janitor cron) sets
 *   the cutoff in seconds — anything older than (now - cutoff_s) flips to status='abandoned'.
 *   matches Luarmor's published 70-minute completion SLA when called with cutoff_s=4200.
 * @param {number} cutoff_s
 * @returns {Promise<number>} number of rows updated
 */
export async function click_mark_abandoned_stale(cutoff_s: number): Promise<number> {

  const cutoff_iso = new Date(Date.now() - cutoff_s * 1000).toISOString()
  const now_iso    = new Date().toISOString()
  const { data, error } = await get_supabase()
    .from('reward_clicks')
    .update({ status: 'abandoned', abandoned_at: now_iso })
    .eq('status', 'in_progress')
    .lt('started_at', cutoff_iso)
    .select('id')

  if (error) throw error
  return (data as { id: string }[] | null)?.length ?? 0

}

/**
 * @description partial update of a click (status transitions, finished_at, etc.)
 * @param {string} id
 * @param {Partial<Omit<reward_click_row, 'id' | 'reward_id' | 'started_at'>>} patch
 * @returns {Promise<void>}
 */
export async function click_update(
  id   : string,
  patch: Partial<Omit<reward_click_row, 'id' | 'reward_id' | 'started_at'>>,
): Promise<void> {

  const { error } = await get_supabase()
    .from('reward_clicks')
    .update(patch)
    .eq('id', id)

  if (error) throw error

}

/**
 * @description atomically transition reward_clicks.status from 'in_progress' to 'processing'.
 *   used by /finish to guard the critical section against concurrent double-claim. PostgREST
 *   compiles `.eq('id', x).eq('status', 'in_progress')` into a single UPDATE WHERE ... that
 *   Postgres evaluates after taking the row lock, so two concurrent calls with the same
 *   click_token serialize and only the first sees `status='in_progress'`. returns true when
 *   this caller won the CAS.
 * @param {string} id
 * @returns {Promise<boolean>}
 */
export async function click_cas_to_processing(id: string): Promise<boolean> {

  const { data, error } = await get_supabase()
    .from('reward_clicks')
    .update({ status: 'processing' })
    .eq('id',     id)
    .eq('status', 'in_progress')
    .select('id')
    .maybeSingle()

  if (error) throw error
  return data !== null

}

/**
 * @description rollback reward_clicks.status from 'processing' back to 'in_progress'. used by
 *   /finish when a post-CAS validity check rejects (checkpoints incomplete, no script available)
 *   or the insert/extend fails — lets the visitor retry. the rollback is gated on status='processing'
 *   so it never overwrites a terminal 'completed' / 'blocked' / 'abandoned' transition.
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function click_rollback_processing(id: string): Promise<void> {

  const { error } = await get_supabase()
    .from('reward_clicks')
    .update({ status: 'in_progress' })
    .eq('id',     id)
    .eq('status', 'processing')

  if (error) throw error

}

/**
 * @description purge finished reward_clicks rows older than `days_to_keep`. status filter keeps
 *   any `in_progress` row alive regardless of age — the janitor (click_mark_abandoned_stale)
 *   flips stuck ones to `abandoned` first, then this cron sweeps them on the next pass. 30-day
 *   default — all read look-backs (cooldown, blacklist, cap) max out well under 30d, and
 *   reward_analytics_daily is the pre-aggregated source of truth for older trends.
 *   reward_completions rows cascade-delete via FK reward_completions_click_id_fkey.
 * @param {number} days_to_keep  rows newer than now() - <days_to_keep> days are kept
 * @returns {Promise<number>}    count of deleted rows
 */
export async function click_purge_old(days_to_keep: number): Promise<number> {

  if (days_to_keep <= 0) return 0
  const cutoff_iso = new Date(Date.now() - days_to_keep * 86400_000).toISOString()
  const { error, count } = await get_supabase()
    .from('reward_clicks')
    .delete({ count: 'exact' })
    .lt('started_at', cutoff_iso)
    .in('status', ['completed', 'abandoned', 'blocked'])
  if (error) throw error
  return count ?? 0

}

/**
 * @description aggregate counts across a set of rewards for the live-analytics fallback used
 *   while the analytics rollup table is deferred to v1.1. Returns counts grouped by status.
 * @param {string[]} reward_ids
 * @returns {Promise<Record<reward_click_status, number>>}
 */
export async function click_status_counts(
  reward_ids: string[],
): Promise<Record<reward_click_status, number>> {

  const empty: Record<reward_click_status, number> = {
    in_progress: 0, processing: 0, completed: 0, abandoned: 0, blocked: 0,
  }
  if (!reward_ids.length) return empty

  const { data, error } = await get_supabase()
    .from('reward_clicks')
    .select('status')
    .in('reward_id', reward_ids)

  if (error) throw error
  const out = { ...empty }
  for (const r of (data as { status: reward_click_status }[]) ?? []) {
    out[r.status] = (out[r.status] ?? 0) + 1
  }
  return out

}

/**
 * @description fetch raw clicks for owner's rewards within a window — used to assemble live
 *   chart_activity / top_region / tab_type / vpn_status / top_browser without a rollup.
 * @param {string[]} reward_ids
 * @param {number}   days
 * @returns {Promise<reward_click_row[]>}
 */
export async function clicks_in_window(
  reward_ids: string[],
  days      : number,
): Promise<reward_click_row[]> {

  if (!reward_ids.length) return []
  const cutoff_iso = new Date(Date.now() - days * 86400_000).toISOString()
  // - explicit column list + LIMIT 50k. previous `select('*')` returned ~20 cols × all rows in    - \\
  // - window — a popular reward (100k+ clicks/day) would burn ~250 MB egress per dashboard open    - \\
  // - and risk Supabase connection-pool exhaustion. analytics consumer (v3.rewards.controller        - \\
  // - chart_activity / top_region / tab_type / vpn_status / top_browser) only reads these cols.      - \\
  // - rollup table reward_analytics_daily covers anything older / larger; live window stays bounded. - \\
  const { data, error } = await get_supabase()
    .from('reward_clicks')
    .select('reward_id, status, country_code, browser, device_tab_type, vpn_flagged, started_at, finished_at')
    .in('reward_id', reward_ids)
    .gte('started_at', cutoff_iso)
    .order('started_at', { ascending: true })
    .limit(50_000)

  if (error) throw error
  return (data as reward_click_row[]) ?? []

}
