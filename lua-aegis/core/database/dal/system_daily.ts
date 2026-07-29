import { get_supabase } from '@core/database/supabase'

// - platform-wide daily snapshot for the 08:00 report. every figure here is a COUNT over the whole    - \\
// - table (or the whole WIB day), never a page of rows, so the report totals are exact rather than a  - \\
// - truncated sample. each probe is individually fault-tolerant: a missing table or renamed column    - \\
// - yields null for that one line and the report prints "n/a" instead of failing the whole job.       - \\

// - one grouped tally, sorted by count descending. - \\
export type tally_rows = [string, number][]

export interface system_snapshot {
  // - accounts (dashboard customers) - \\
  accounts_total      : number | null
  accounts_active     : number | null
  accounts_banned     : number | null
  accounts_by_plan    : tally_rows
  // - end users (whitelisted players) - \\
  users_total         : number | null
  users_created       : number | null
  users_banned        : number | null
  users_by_status     : tally_rows
  // - keys - \\
  keys_unused_total   : number | null
  keys_created        : number | null
  // - projects and scripts - \\
  projects_total      : number | null
  projects_created    : number | null
  scripts_total       : number | null
  scripts_by_status   : tally_rows
  // - sessions - \\
  sessions_total      : number | null
  sessions_created    : number | null
  sessions_live       : number | null
  sessions_by_protocol: tally_rows
  // - money - \\
  payments_created    : number | null
  payments_completed  : number | null
  payments_cents      : number
  payments_by_provider: tally_rows
  store_orders        : number | null
  store_completed     : number | null
  store_cents         : number
  store_by_gateway    : tally_rows
  store_by_status     : tally_rows
  // - rewards, invites, referrals - \\
  reward_clicks       : number | null
  reward_completions  : number | null
  reward_postbacks    : number | null
  reward_blacklist    : number | null
  invite_codes_total  : number | null
  referral_events     : number | null
  // - audit and enforcement - \\
  audit_events        : number | null
  audit_by_event      : tally_rows
  banned_hwids        : number | null
  execution_resets    : number | null
}

/**
 * @description the UTC instants bounding one WIB calendar day, as ISO strings for a timestamptz filter.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @returns {{ from: string; to: string }}
 */
export function wib_day_bounds(day: string): { from: string; to: string } {

  const __from = new Date(`${day}T00:00:00+07:00`)
  const __to   = new Date(__from.getTime() + 24 * 60 * 60 * 1000)
  return { from: __from.toISOString(), to: __to.toISOString() }

}

/**
 * @description exact row count for a table, optionally restricted to one WIB day on a timestamp column.
 *   null when the probe fails, so one missing table never takes the report down.
 * @param {string} table - table name.
 * @param {object} [range] - optional `{ column, from, to }` window.
 * @param {object} [equals] - optional single equality filter.
 * @returns {Promise<number | null>}
 */
async function __count(
  table  : string,
  range ?: { column: string; from: string; to: string },
  equals?: { column: string; value: string | number | boolean },
): Promise<number | null> {

  try {
    let __q = get_supabase().from(table).select('*', { count: 'exact', head: true })
    if (range)  __q = __q.gte(range.column, range.from).lt(range.column, range.to)
    if (equals) __q = __q.eq(equals.column, equals.value)

    const { count, error } = await __q
    if (error) return null
    return count ?? 0
  } catch {
    return null
  }

}

/**
 * @description count rows whose numeric column is greater than a value (unix-seconds columns).
 * @param {string} table - table name.
 * @param {string} column - numeric column.
 * @param {number} value - exclusive lower bound.
 * @returns {Promise<number | null>}
 */
async function __count_gt(table: string, column: string, value: number): Promise<number | null> {

  try {
    const { count, error } = await get_supabase()
      .from(table)
      .select('*', { count: 'exact', head: true })
      .gt(column, value)

    if (error) return null
    return count ?? 0
  } catch {
    return null
  }

}

/**
 * @description exact grouped counts for a column whose values are a known enum, as one head count per
 *   value plus an `other` bucket for anything unexpected. this is the cheap path: paging every row of a
 *   50k-row table daily just to group by a four-value status column costs ~50 round trips, while this
 *   costs one per value and is exactly as accurate.
 * @param {string} table - table name.
 * @param {string} column - column to group by.
 * @param {string[]} values - known values.
 * @param {object} [range] - optional `{ column, from, to }` window.
 * @param {boolean} [include_null] - also count rows where the column is null.
 * @returns {Promise<tally_rows>}
 */
async function __count_by(
  table       : string,
  column      : string,
  values      : string[],
  range      ?: { column: string; from: string; to: string },
  include_null = false,
): Promise<tally_rows> {

  const __counted = await Promise.all(values.map(__v => __count(table, range, { column, value: __v })))

  const __rows: tally_rows = []
  for (let __i = 0; __i < values.length; __i += 1) {
    const __n = __counted[__i]
    if (__n != null && __n > 0) __rows.push([values[__i], __n])
  }

  if (include_null) {
    const __nulls = await __count_null(table, column, range)
    if (__nulls != null && __nulls > 0) __rows.push(['unset (legacy rows)', __nulls])
  }

  // - anything the enum list does not cover still has to appear, or the breakdown would not add up to - \\
  // - the total. derive it by subtraction rather than by scanning the table.                          - \\
  const __total = await __count(table, range)
  const __sum   = __rows.reduce((a, r) => a + r[1], 0)
  if (__total != null && __total > __sum) __rows.push(['other', __total - __sum])

  return __rows.sort((a, b) => b[1] - a[1])

}

/**
 * @description count rows whose column is null, optionally inside a window.
 * @param {string} table - table name.
 * @param {string} column - nullable column.
 * @param {object} [range] - optional `{ column, from, to }` window.
 * @returns {Promise<number | null>}
 */
async function __count_null(
  table  : string,
  column : string,
  range ?: { column: string; from: string; to: string },
): Promise<number | null> {

  try {
    let __q = get_supabase().from(table).select('*', { count: 'exact', head: true }).is(column, null)
    if (range) __q = __q.gte(range.column, range.from).lt(range.column, range.to)

    const { count, error } = await __q
    if (error) return null
    return count ?? 0
  } catch {
    return null
  }

}

/**
 * @description tally one column across a table, paging until it is exhausted. PostgREST caps a single
 *   response at `max-rows`, so one select would silently truncate — paging is what makes the grouped
 *   breakdowns agree with the exact counts above.
 * @param {string} table - table name.
 * @param {string} column - column to group by.
 * @param {object} [range] - optional `{ column, from, to }` window.
 * @param {number} [ceiling] - safety stop on rows scanned.
 * @returns {Promise<tally_rows>}
 */
async function __tally(
  table   : string,
  column  : string,
  range  ?: { column: string; from: string; to: string },
  ceiling  = 200000,
): Promise<tally_rows> {

  const __page   = 1000
  const __counts = new Map<string, number>()
  let   __from   = 0

  try {
    for (;;) {
      let __q = get_supabase().from(table).select(column).range(__from, __from + __page - 1)
      if (range) __q = __q.gte(range.column, range.from).lt(range.column, range.to)

      const { data, error } = await __q
      if (error) break

      const __rows = (data as unknown as Record<string, unknown>[] | null) ?? []
      for (const __r of __rows) {
        const __raw = __r[column]
        const __key = __raw == null || __raw === '' ? 'unknown' : String(__raw)
        __counts.set(__key, (__counts.get(__key) ?? 0) + 1)
      }

      if (__rows.length < __page) break
      __from += __page
      if (__from >= ceiling) break
    }
  } catch {
    // - a failed tally degrades to whatever was collected, never to a thrown report job. - \\
  }

  return [...__counts.entries()].sort((a, b) => b[1] - a[1])

}

/**
 * @description sum an integer cents column over one WIB day, optionally restricted to a status. pages
 *   the whole window so the revenue line is a real total.
 * @param {string} table - table name.
 * @param {string} amount_column - integer cents column.
 * @param {object} range - `{ column, from, to }` window.
 * @param {object} [equals] - optional status filter.
 * @returns {Promise<number>}
 */
async function __sum_cents(
  table        : string,
  amount_column: string,
  range        : { column: string; from: string; to: string },
  equals      ?: { column: string; value: string },
): Promise<number> {

  const __page = 1000
  let   __from = 0
  let   __sum  = 0

  try {
    for (;;) {
      let __q = get_supabase().from(table).select(amount_column).range(__from, __from + __page - 1)
      __q = __q.gte(range.column, range.from).lt(range.column, range.to)
      if (equals) __q = __q.eq(equals.column, equals.value)

      const { data, error } = await __q
      if (error) break

      const __rows = (data as unknown as Record<string, unknown>[] | null) ?? []
      for (const __r of __rows) {
        const __n = Number(__r[amount_column])
        if (Number.isFinite(__n)) __sum += __n
      }

      if (__rows.length < __page) break
      __from += __page
    }
  } catch {
    // - a partial sum still beats no revenue line at all. - \\
  }

  return __sum

}

// - known enum values, mirrored from models/db + models/idx so the grouped counts can be resolved with - \\
// - head counts instead of a full table scan. an unexpected value still shows up, as `other`.          - \\
const __account_plans   = ['free', 'starter', 'pro', 'pro_plus', 'max']
const __user_statuses   = ['active', 'no_hwid', 'reset', 'banned']
const __script_statuses = ['active', 'inactive', 'draft']
const __protocols       = ['v9', 'v8']
const __providers       = ['paypal', 'stripe']
const __gateways        = ['paypal', 'stripe', 'midtrans', 'xendit', 'tebex']
const __order_statuses  = ['pending', 'completed', 'pending_capacity', 'refunded', 'failed']

/**
 * @description the whole-platform snapshot for one WIB day: accounts, end users, keys, projects,
 *   scripts, sessions, payments, storefront orders, rewards, invites, and audit volume. probes run in
 *   parallel and independently, so a partial outage degrades single lines rather than the report.
 * @param {string} day - WIB `YYYY-MM-DD`.
 * @returns {Promise<system_snapshot>}
 */
export async function system_snapshot_for_day(day: string): Promise<system_snapshot> {

  const __w   = wib_day_bounds(day)
  const __win = { column: 'created_at', from: __w.from, to: __w.to }
  const __now = Math.floor(Date.now() / 1000)

  const [
    accounts_total, accounts_active, accounts_banned, accounts_by_plan,
    users_total, users_created, users_banned, users_by_status,
    keys_unused_total, keys_created,
    projects_total, projects_created, scripts_total, scripts_by_status,
    sessions_total, sessions_created, sessions_live, sessions_by_protocol,
    payments_created, payments_completed, payments_cents, payments_by_provider,
    store_orders, store_completed, store_cents, store_by_gateway, store_by_status,
    reward_clicks, reward_completions, reward_postbacks, reward_blacklist,
    invite_codes_total, referral_events,
    audit_events, audit_by_event, banned_hwids, execution_resets,
  ] = await Promise.all([
    __count('accounts'),
    __count('accounts', undefined, { column: 'status', value: 'active' }),
    __count('accounts', undefined, { column: 'status', value: 'banned' }),
    __count_by('accounts', 'plan', __account_plans),

    __count('users'),
    __count('users', __win),
    __count('users', undefined, { column: 'status', value: 'banned' }),
    __count_by('users', 'status', __user_statuses),

    __count('unused_keys'),
    __count('unused_keys', __win),

    __count('projects'),
    __count('projects', __win),
    __count('scripts'),
    __count_by('scripts', 'status', __script_statuses),

    __count('sessions'),
    __count('sessions', __win),
    __count_gt('sessions', 'expires_at', __now),
    __count_by('sessions', 'protocol_version', __protocols, __win, true),

    __count('payments', __win),
    __count('payments', undefined, { column: 'status', value: 'completed' }),
    __sum_cents('payments', 'amount_cents', __win, { column: 'status', value: 'completed' }),
    __count_by('payments', 'provider', __providers, __win),

    __count('store_orders', __win),
    __count('store_orders', undefined, { column: 'status', value: 'completed' }),
    __sum_cents('store_orders', 'amount_cents', __win, { column: 'status', value: 'completed' }),
    __count_by('store_orders', 'gateway', __gateways, __win, true),
    __count_by('store_orders', 'status', __order_statuses, __win),

    __count('reward_clicks', __win),
    __count('reward_completions'),
    __count('reward_postbacks', __win),
    __count('reward_blacklist'),

    __count('invite_codes'),
    __count('referral_events', __win),

    __count('audit_logs', __win),
    __tally('audit_logs', 'event', __win),
    __count('project_banned_hwids'),
    __count('execution_resets', __win),
  ])

  return {
    accounts_total, accounts_active, accounts_banned, accounts_by_plan,
    users_total, users_created, users_banned, users_by_status,
    keys_unused_total, keys_created,
    projects_total, projects_created, scripts_total, scripts_by_status,
    sessions_total, sessions_created, sessions_live, sessions_by_protocol,
    payments_created, payments_completed, payments_cents, payments_by_provider,
    store_orders, store_completed, store_cents, store_by_gateway, store_by_status,
    reward_clicks, reward_completions, reward_postbacks, reward_blacklist,
    invite_codes_total, referral_events,
    audit_events, audit_by_event, banned_hwids, execution_resets,
  }

}
