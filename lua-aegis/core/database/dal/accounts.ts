import { get_supabase }                          from '@core/database/supabase'
import { invite_history_cache_invalidate }      from '@core/cache/invite_history_cache'
import type { account_record,
              account_status,
              account_invite_history_entry }    from '@/models/db'
import type { account_plan }                     from '@/models'

// - accounts DAL — all CRUD operations on the accounts table - \\

export type { account_record }

/**
 * @description find account by Discord snowflake
 * @param {string} discord_id
 * @returns {Promise<account_record | null>}
 */
export async function account_by_discord(discord_id: string): Promise<account_record | null> {
  const { data, error } = await get_supabase()
    .from('accounts')
    .select('*')
    .eq('discord_id', discord_id)
    .maybeSingle()

  if (error) throw error
  return data
}

/**
 * @description find account by account UUID
 * @param {string} id
 * @returns {Promise<account_record | null>}
 */
export async function account_by_id(id: string): Promise<account_record | null> {
  const { data, error } = await get_supabase()
    .from('accounts')
    .select('*')
    .eq('id', id)
    .maybeSingle()

  if (error) throw error
  return data
}

/**
 * @description find account by dashboard API key (for sign-in)
 * @param {string} api_key
 * @returns {Promise<account_record | null>}
 */
export async function account_by_api_key(api_key: string): Promise<account_record | null> {
  const { data, error } = await get_supabase()
    .from('accounts')
    .select('*')
    .eq('api_key', api_key)
    .maybeSingle()

  if (error) throw error
  return data
}

/**
 * @description resolve only the owner's Discord id for an API key — narrow `select('discord_id')`
 *   instead of the full row. used by the operator stats fan-out where 12 keys are resolved at once
 *   and only the owner id is shown.
 * @param {string} api_key
 * @returns {Promise<string | null>} the owner's discord_id, or null if the key is unknown
 */
export async function account_owner_by_api_key(api_key: string): Promise<string | null> {
  const { data, error } = await get_supabase()
    .from('accounts')
    .select('discord_id')
    .eq('api_key', api_key)
    .maybeSingle()

  if (error) throw error
  return data?.discord_id ?? null
}

/**
 * @description find an account by email, case-insensitively. emails are normalized to lowercase on
 *   every write (sign-up / set-credentials / email change), so an exact `.eq` on the lowercased input
 *   is both correct and safe — `.ilike` was avoided because the user-supplied value would be
 *   interpreted as a LIKE pattern (a bare `%` would match every account). when more than one row
 *   shares an email (a legacy unverified row + a freshly verified one) the verified row is preferred.
 * @param {string} email
 * @returns {Promise<account_record | null>}
 */
export async function account_by_email(email: string): Promise<account_record | null> {

  const __normalized = email.trim().toLowerCase()
  const { data, error } = await get_supabase()
    .from('accounts')
    .select('*')
    .eq('email', __normalized)
    .order('email_verified', { ascending: false })
    .limit(1)
    .maybeSingle()

  // - return null for a genuine "no row", but LOG a real DB error first so an outage on this auth-hot - \\
  // - path is visible (callers fail closed on null, so we keep that contract — we just stop hiding it). - \\
  if (error) {
    console.log('[ - ACCOUNTS - ] account_by_email lookup failed:', error.message)
    return null
  }
  return (data as account_record | null) ?? null

}

/**
 * @description create a new account record, returns the created row
 * @param {Omit<account_record, 'id' | 'created_at' | 'updated_at'>} params
 * @returns {Promise<account_record>}
 */
export async function account_create(
  params: Omit<account_record, 'id' | 'created_at' | 'updated_at' | 'status' | 'banned_at' | 'ban_reason'>,
): Promise<account_record> {
  const { data, error } = await get_supabase()
    .from('accounts')
    .insert(params)
    .select()
    .single()

  if (error) throw error
  return data
}

/**
 * @description update account fields by ID
 * @param {string} id
 * @param {Partial<account_record>} patch
 * @returns {Promise<void>}
 */
export async function account_update(id: string, patch: Partial<account_record>): Promise<void> {
  const { error } = await get_supabase()
    .from('accounts')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)

  if (error) throw error
}

/**
 * @description prepend an invite history entry to accounts.invite_history (jsonb array).
 *   fetches the current array, prepends the new entry, then writes it back.
 * @param {string} id    - account UUID
 * @param {account_invite_history_entry} entry
 * @returns {Promise<void>}
 */
export async function account_push_invite_history(id: string, entry: account_invite_history_entry): Promise<void> {

  const { data, error: read_err } = await get_supabase()
    .from('accounts')
    .select('invite_history')
    .eq('id', id)
    .single()

  if (read_err) throw read_err

  const current = (data?.invite_history ?? []) as account_invite_history_entry[]

  const { error: write_err } = await get_supabase()
    .from('accounts')
    .update({
      invite_history: [entry, ...current],
      updated_at    : new Date().toISOString(),
    })
    .eq('id', id)

  if (write_err) throw write_err

  // - drop the cached snapshot so the next GET /api/v3/accounts/:id/invite-history re-reads from DB. - \\
  // - without this the cache (60s TTL) serves the pre-push array and the new entry "ga muncul".      - \\
  await invite_history_cache_invalidate(id)

}

export interface accounts_list_row {
  id              : string
  discord_id      : string
  username        : string
  plan            : account_plan
  status          : account_status
  expiry_date_unix: number
  reg_date_unix   : number
}

/**
 * @description paginated account listing for the admin bot, newest first. fetches limit+1 rows to
 *   tell the caller whether another page exists.
 * @param {{ plan?: account_plan; limit: number; offset: number }} filter
 * @returns {Promise<{ rows: accounts_list_row[]; has_more: boolean }>}
 */
export async function accounts_list(
  filter: { plan?: account_plan; limit: number; offset: number },
): Promise<{ rows: accounts_list_row[]; has_more: boolean }> {

  let q = get_supabase()
    .from('accounts')
    .select('id, discord_id, username, plan, status, expiry_date_unix, reg_date_unix')

  if (filter.plan) q = q.eq('plan', filter.plan)

  const { data, error } = await q
    .order('reg_date_unix', { ascending: false })
    .range(filter.offset, filter.offset + filter.limit)

  if (error) throw error

  const all      = (data ?? []) as accounts_list_row[]
  const has_more = all.length > filter.limit
  return { rows: has_more ? all.slice(0, filter.limit) : all, has_more }

}

/**
 * @description atomically consume one monthly obfuscation slot for an account (migration 078 RPC).
 *   resets the counter on a new UTC month, then returns false if the cap is reached, true otherwise.
 * @param {string} account_id
 * @param {number} cap - integer monthly cap for the account's plan
 * @returns {Promise<boolean>} true when a slot was consumed
 */
export async function account_try_consume_obfuscation(account_id: string, cap: number): Promise<boolean> {

  const { data, error } = await get_supabase().rpc('account_try_consume_obfuscation', { p_account_id: account_id, p_cap: cap })
  if (error) throw error
  return data === true

}

/**
 * @description refund one obfuscation slot (floored at 0) — used when an obfuscation fails after the
 *   slot was consumed (migration 078 RPC).
 * @param {string} account_id
 * @returns {Promise<void>}
 */
export async function account_refund_obfuscation(account_id: string): Promise<void> {

  const { error } = await get_supabase().rpc('account_refund_obfuscation', { p_account_id: account_id })
  if (error) throw error

}

/**
 * @description atomically consume one monthly EXECUTION slot for an account (migration 115 RPC).
 *   resets the counter on a new UTC month, then returns false if the cap is reached, true otherwise.
 * @param {string} account_id
 * @param {number} cap - integer monthly execution cap for the account's plan
 * @returns {Promise<boolean>} true when a slot was consumed
 */
export async function account_try_consume_execution(account_id: string, cap: number): Promise<boolean> {

  const { data, error } = await get_supabase().rpc('account_try_consume_execution', { p_account_id: account_id, p_cap: cap })
  if (error) throw error
  return data === true

}

/**
 * @description refund one execution slot (floored at 0) — migration 115 RPC. kept for symmetry.
 * @param {string} account_id
 * @returns {Promise<void>}
 */
export async function account_refund_execution(account_id: string): Promise<void> {

  const { error } = await get_supabase().rpc('account_refund_execution', { p_account_id: account_id })
  if (error) throw error

}

/**
 * @description atomically reserve N active-key slots for an account (migration 080 RPC). holds a
 *   SELECT ... FOR UPDATE lock on the accounts row so concurrent callers for the same account
 *   serialize and can't collectively exceed the cap. returns true when reservation succeeded,
 *   false when the cap would be exceeded. caller must release on insert failure via
 *   account_release_keys.
 * @param {string} account_id
 * @param {number} count - how many key slots to reserve
 * @param {number} cap   - per-plan active-keys cap (integer)
 * @returns {Promise<boolean>} true when the slots were consumed
 */
export async function account_try_consume_keys(account_id: string, count: number, cap: number): Promise<boolean> {

  const { data, error } = await get_supabase().rpc('account_try_consume_keys', {
    p_account_id: account_id,
    p_count     : count,
    p_cap       : cap,
  })
  if (error) throw error
  return data === true

}

/**
 * @description release N active-key slots (floored at 0) — used when an insert fails after consume
 *   succeeded, OR when keys are deleted so the counter eventually re-syncs (migration 080 RPC).
 * @param {string} account_id
 * @param {number} count - how many slots to release
 * @returns {Promise<void>}
 */
export async function account_release_keys(account_id: string, count: number): Promise<void> {

  const { error } = await get_supabase().rpc('account_release_keys', {
    p_account_id: account_id,
    p_count     : count,
  })
  if (error) throw error

}
