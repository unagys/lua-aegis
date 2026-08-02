import { get_supabase }                        from '@core/database/supabase'
import * as users_dal                          from '@core/database/dal/users'
import type { store_config_row,
              store_gateway_row,
              store_gateway_id,
              store_gateway_mode,
              store_product_row,
              store_discount_row,
              store_order_row,
              store_order_status,
              store_order_source }             from '@/models/db'

// - store DAL (account-level, native gateways). config is a per-account singleton; gateways/products/     - \\
// - discounts/orders hang off account_id. idempotency lives on (account_id, order_ref); the guarded        - \\
// - complete/refund transitions make mint + revoke exactly-once.                                           - \\

export interface store_minted_key_revocation {
  claimed_user_id : string | null
  claimed_deleted : boolean
  unused_deleted  : boolean
  expired_count   : number
  session_ids     : string[]
}

// !!! CONFIG !!! \\

/**
 * @description read an account's store config. null when never opened.
 * @param {string} account_id
 * @returns {Promise<store_config_row | null>}
 */
export async function store_config_get(account_id: string): Promise<store_config_row | null> {

  const { data, error } = await get_supabase()
    .from('store_config')
    .select('*')
    .eq('account_id', account_id)
    .maybeSingle()

  if (error || !data) return null
  return data as store_config_row

}

/**
 * @description upsert an account's store config (enabled / require_discord / legal copy / branding).
 * @param {string} account_id
 * @param {{ enabled?, require_discord?, tos_text?, privacy_text?, brand_name?, brand_product?, brand_logo_url?, brand_banner_url?, preview_token? }} patch
 * @returns {Promise<store_config_row>}
 */
export async function store_config_upsert(
  account_id: string,
  patch     : {
    enabled        ?: boolean
    require_discord?: boolean
    tos_text       ?: string | null
    privacy_text   ?: string | null
    brand_name     ?: string | null
    brand_product  ?: string | null
    brand_logo_url  ?: string | null
    brand_banner_url?: string | null
    preview_token   ?: string | null
  },
): Promise<store_config_row> {

  const { data, error } = await get_supabase()
    .from('store_config')
    .upsert({ account_id, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
    .select()
    .single()

  if (error) throw error
  return data as store_config_row

}

// !!! GATEWAYS !!! \\

/**
 * @description all configured gateways for an account.
 * @param {string} account_id
 * @returns {Promise<store_gateway_row[]>}
 */
export async function store_gateways_by_account(account_id: string): Promise<store_gateway_row[]> {

  const { data, error } = await get_supabase()
    .from('store_gateways')
    .select('*')
    .eq('account_id', account_id)

  if (error) throw error
  return (data ?? []) as store_gateway_row[]

}

/**
 * @description fetch one gateway connection for an account. null when not configured.
 * @param {string} account_id
 * @param {store_gateway_id} gateway
 * @returns {Promise<store_gateway_row | null>}
 */
export async function store_gateway_get(account_id: string, gateway: store_gateway_id): Promise<store_gateway_row | null> {

  const { data, error } = await get_supabase()
    .from('store_gateways')
    .select('*')
    .eq('account_id', account_id)
    .eq('gateway', gateway)
    .maybeSingle()

  if (error || !data) return null
  return data as store_gateway_row

}

/**
 * @description upsert a gateway connection (encrypted credentials / mode / enabled). credentials omitted
 *   → keep the existing value.
 * @param {string} account_id
 * @param {store_gateway_id} gateway
 * @param {{ credentials?, mode?, enabled? }} patch
 * @returns {Promise<store_gateway_row>}
 */
export async function store_gateway_upsert(
  account_id: string,
  gateway   : store_gateway_id,
  patch     : { credentials?: string; mode?: store_gateway_mode; enabled?: boolean },
): Promise<store_gateway_row> {

  const { data, error } = await get_supabase()
    .from('store_gateways')
    .upsert({ account_id, gateway, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'account_id,gateway' })
    .select()
    .single()

  if (error) throw error
  return data as store_gateway_row

}

/**
 * @description delete a gateway connection.
 * @param {string} account_id
 * @param {store_gateway_id} gateway
 * @returns {Promise<void>}
 */
export async function store_gateway_delete(account_id: string, gateway: store_gateway_id): Promise<void> {

  const { error } = await get_supabase()
    .from('store_gateways')
    .delete()
    .eq('account_id', account_id)
    .eq('gateway', gateway)

  if (error) throw error

}

// !!! PRODUCTS !!! \\

/**
 * @description every product for an account (owner view), display-ordered.
 * @param {string} account_id
 * @returns {Promise<store_product_row[]>}
 */
export async function store_products_by_account(account_id: string): Promise<store_product_row[]> {

  const { data, error } = await get_supabase()
    .from('store_products')
    .select('*')
    .eq('account_id', account_id)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })

  if (error) throw error
  return (data ?? []) as store_product_row[]

}

/**
 * @description only ACTIVE products for an account — the public storefront view.
 * @param {string} account_id
 * @returns {Promise<store_product_row[]>}
 */
export async function store_products_active_by_account(account_id: string): Promise<store_product_row[]> {

  const { data, error } = await get_supabase()
    .from('store_products')
    .select('*')
    .eq('account_id', account_id)
    .eq('active', true)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })

  if (error) throw error
  return (data ?? []) as store_product_row[]

}

/**
 * @description fetch one product scoped to its account. null when not found.
 * @param {string} id
 * @param {string} account_id
 * @returns {Promise<store_product_row | null>}
 */
export async function store_product_get(id: string, account_id: string): Promise<store_product_row | null> {

  const { data, error } = await get_supabase()
    .from('store_products')
    .select('*')
    .eq('id', id)
    .eq('account_id', account_id)
    .maybeSingle()

  if (error || !data) return null
  return data as store_product_row

}

/**
 * @description create a product (tier).
 * @param {object} params
 * @returns {Promise<store_product_row>}
 */
export async function store_product_create(params: {
  account_id   : string
  project_id   : string
  script_id    : string | null
  label        : string
  duration_days: number | null
  amount_cents : number
  currency     : string
  active       : boolean
  sort_order   : number
}): Promise<store_product_row> {

  const { data, error } = await get_supabase()
    .from('store_products')
    .insert(params)
    .select()
    .single()

  if (error) throw error
  return data as store_product_row

}

/**
 * @description update a product scoped to its account. null when not found.
 * @param {string} id
 * @param {string} account_id
 * @param {Partial<...>} patch
 * @returns {Promise<store_product_row | null>}
 */
export async function store_product_update(
  id        : string,
  account_id: string,
  patch     : Partial<Pick<store_product_row,
    'project_id' | 'script_id' | 'label' | 'duration_days' | 'amount_cents' | 'currency' | 'active' | 'sort_order'>>,
): Promise<store_product_row | null> {

  const { data, error } = await get_supabase()
    .from('store_products')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('account_id', account_id)
    .select()
    .maybeSingle()

  if (error || !data) return null
  return data as store_product_row

}

/**
 * @description delete a product scoped to its account.
 * @param {string} id
 * @param {string} account_id
 * @returns {Promise<void>}
 */
export async function store_product_delete(id: string, account_id: string): Promise<void> {

  const { error } = await get_supabase()
    .from('store_products')
    .delete()
    .eq('id', id)
    .eq('account_id', account_id)

  if (error) throw error

}

// !!! DISCOUNTS !!! \\

/**
 * @description all discount codes for an account (owner view).
 * @param {string} account_id
 * @returns {Promise<store_discount_row[]>}
 */
export async function store_discounts_by_account(account_id: string): Promise<store_discount_row[]> {

  const { data, error } = await get_supabase()
    .from('store_discounts')
    .select('*')
    .eq('account_id', account_id)
    .order('created_at', { ascending: false })

  if (error) throw error
  return (data ?? []) as store_discount_row[]

}

/**
 * @description look up a discount by code (case-insensitive) within an account. null when unknown.
 * @param {string} account_id
 * @param {string} code
 * @returns {Promise<store_discount_row | null>}
 */
export async function store_discount_by_code(account_id: string, code: string): Promise<store_discount_row | null> {

  const { data, error } = await get_supabase()
    .from('store_discounts')
    .select('*')
    .eq('account_id', account_id)
    .eq('code', code.toUpperCase())
    .maybeSingle()

  if (error || !data) return null
  return data as store_discount_row

}

/**
 * @description look up a discount by id within an account. null when unknown.
 * @param {string} id
 * @param {string} account_id
 * @returns {Promise<store_discount_row | null>}
 */
export async function store_discount_get(id: string, account_id: string): Promise<store_discount_row | null> {

  const { data, error } = await get_supabase()
    .from('store_discounts')
    .select('*')
    .eq('id', id)
    .eq('account_id', account_id)
    .maybeSingle()

  if (error || !data) return null
  return data as store_discount_row

}

/**
 * @description create a discount code.
 * @param {object} params
 * @returns {Promise<store_discount_row>}
 */
export async function store_discount_create(params: {
  account_id     : string
  code           : string
  kind           : store_discount_row['kind']
  amount         : number
  bonus_days     : number
  max_redemptions: number | null
  expires_at     : number | null
  active         : boolean
}): Promise<store_discount_row> {

  const { data, error } = await get_supabase()
    .from('store_discounts')
    .insert({ ...params, code: params.code.toUpperCase() })
    .select()
    .single()

  if (error) throw error
  return data as store_discount_row

}

/**
 * @description update a discount scoped to its account. null when not found.
 * @param {string} id
 * @param {string} account_id
 * @param {Partial<...>} patch
 * @returns {Promise<store_discount_row | null>}
 */
export async function store_discount_update(
  id        : string,
  account_id: string,
  patch     : Partial<Pick<store_discount_row,
    'code' | 'kind' | 'amount' | 'bonus_days' | 'max_redemptions' | 'expires_at' | 'active'>>,
): Promise<store_discount_row | null> {

  const __patch = patch.code ? { ...patch, code: patch.code.toUpperCase() } : patch
  const { data, error } = await get_supabase()
    .from('store_discounts')
    .update({ ...__patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('account_id', account_id)
    .select()
    .maybeSingle()

  if (error || !data) return null
  return data as store_discount_row

}

/**
 * @description delete a discount scoped to its account.
 * @param {string} id
 * @param {string} account_id
 * @returns {Promise<void>}
 */
export async function store_discount_delete(id: string, account_id: string): Promise<void> {

  const { error } = await get_supabase()
    .from('store_discounts')
    .delete()
    .eq('id', id)
    .eq('account_id', account_id)

  if (error) throw error

}

/**
 * @description optimistic +1 on redeemed_count guarded by the expected current value (cap-safe).
 * @param {string} id
 * @param {number} expected_count
 * @returns {Promise<boolean>}
 */
export async function store_discount_increment(id: string, expected_count: number): Promise<boolean> {

  const { data, error } = await get_supabase()
    .from('store_discounts')
    .update({ redeemed_count: expected_count + 1, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('redeemed_count', expected_count)
    .select('id')
    .maybeSingle()

  return !error && !!data

}

// !!! ORDERS !!! \\

// - postgrest codes for "that column isn't in the schema": 42703 from postgres, PGRST204 from the - \\
// - schema cache. both mean migration 129 hasn't been applied to this database yet.                - \\
const __unknown_column_codes = ['42703', 'PGRST204']

/**
 * @description true when a supabase error is "unknown column", i.e. the schema is behind the code.
 * @param {unknown} error
 * @returns {boolean}
 */
function __is_unknown_column(error: unknown): boolean {

  const code = (error as { code?: string } | null)?.code
  return !!code && __unknown_column_codes.includes(code)

}

// - a head-only count carries its error in headers, so supabase-js hands back an empty error with no - \\
// - code: unusable for telling "column missing" apart from anything else. probe the column directly.  - \\
// - only a positive result is cached, so the answer heals itself once migration 129 is applied.        - \\
let __is_test_column_present = false

/**
 * @description whether store_orders.is_test exists in this database (migration 129).
 * @returns {Promise<boolean>}
 */
async function __has_is_test_column(): Promise<boolean> {

  if (__is_test_column_present) return true

  const { error } = await get_supabase().from('store_orders').select('is_test').limit(1)
  if (error) {
    console.log('[ - STORE DAL - ] store_orders.is_test missing — apply migration 129_store_test_mode; test orders stay untagged')
    return false
  }

  __is_test_column_present = true
  return true

}

/**
 * @description record a pending order with the mint essentials + gateway + charged amount snapshotted.
 * @param {object} params
 * @returns {Promise<store_order_row>}
 */
export async function store_order_create_pending(params: {
  account_id      : string
  product_id      : string | null
  discount_id     : string | null
  gateway         : store_gateway_id | null
  script_id       : string | null
  project_id      : string | null
  duration_days   : number | null
  label           : string | null
  order_ref       : string
  buyer_discord_id: string | null
  amount_cents    : number | null
  currency        : string | null
  source          : store_order_source
  is_test         : boolean
}): Promise<store_order_row> {

  const { data, error } = await get_supabase()
    .from('store_orders')
    .insert({ ...params, status: 'pending' })
    .select()
    .single()

  if (!error) return data as store_order_row

  // - a database still missing 129_store_test_mode must not take the checkout down with it: drop the - \\
  // - tag and let the buyer through. the order simply reads as a real one until the migration lands.  - \\
  if (!__is_unknown_column(error)) throw error
  console.log('[ - STORE DAL - ] store_orders.is_test missing — apply migration 129_store_test_mode; writing the order untagged')

  const { is_test: _is_test, ...legacy } = params
  void _is_test
  const retry = await get_supabase()
    .from('store_orders')
    .insert({ ...legacy, status: 'pending' })
    .select()
    .single()

  if (retry.error) throw retry.error
  return retry.data as store_order_row

}

/**
 * @description stamp the gateway's own reference id onto a pending order (after create_checkout).
 * @param {string} account_id
 * @param {string} order_ref
 * @param {string} external_ref
 * @returns {Promise<void>}
 */
export async function store_order_set_external_ref(account_id: string, order_ref: string, external_ref: string): Promise<void> {

  await get_supabase()
    .from('store_orders')
    .update({ external_ref, updated_at: new Date().toISOString() })
    .eq('account_id', account_id)
    .eq('order_ref', order_ref)

}

/**
 * @description look up an order by ref within an account. null when unknown.
 * @param {string} account_id
 * @param {string} order_ref
 * @returns {Promise<store_order_row | null>}
 */
export async function store_order_by_ref(account_id: string, order_ref: string): Promise<store_order_row | null> {

  const { data, error } = await get_supabase()
    .from('store_orders')
    .select('*')
    .eq('account_id', account_id)
    .eq('order_ref', order_ref)
    .maybeSingle()

  if (error || !data) return null
  return data as store_order_row

}

/**
 * @description race-safe pending → completed transition stamping the minted key. only the FIRST caller
 *   wins (guard: status in pending/pending_capacity); a replay returns null so minting is exactly-once.
 * @param {string} account_id
 * @param {string} order_ref
 * @param {object} patch
 * @returns {Promise<store_order_row | null>}
 */
export async function store_order_complete_by_ref(
  account_id: string,
  order_ref : string,
  patch     : { minted_key: string; claim_token: string; amount_cents: number | null; currency: string | null },
): Promise<store_order_row | null> {

  const { data, error } = await get_supabase()
    .from('store_orders')
    .update({
      status      : 'completed',
      minted_key  : patch.minted_key,
      claim_token : patch.claim_token,
      amount_cents: patch.amount_cents,
      currency    : patch.currency,
      updated_at  : new Date().toISOString(),
    })
    .eq('account_id', account_id)
    .eq('order_ref', order_ref)
    .in('status', ['pending', 'pending_capacity'])
    .select()
    .maybeSingle()

  if (error || !data) return null
  return data as store_order_row

}

/**
 * @description mark an order pending_capacity — paid but the plan key-cap was full at mint time.
 * @param {string} account_id
 * @param {string} order_ref
 * @returns {Promise<void>}
 */
export async function store_order_mark_capacity_by_ref(account_id: string, order_ref: string): Promise<void> {

  await get_supabase()
    .from('store_orders')
    .update({ status: 'pending_capacity', updated_at: new Date().toISOString() })
    .eq('account_id', account_id)
    .eq('order_ref', order_ref)
    .in('status', ['pending'])

}

/**
 * @description race-safe completed → refunded transition. a replay of an already-refunded order returns
 *   its row so revocation can be retried after a prior database failure.
 * @param {string} account_id
 * @param {string} order_ref
 * @returns {Promise<store_order_row | null>}
 */
export async function store_order_refund_by_ref(account_id: string, order_ref: string): Promise<store_order_row | null> {

  const sb = get_supabase()
  const { data: existing, error: existing_error } = await sb
    .from('store_orders')
    .select('*')
    .eq('account_id', account_id)
    .eq('order_ref', order_ref)
    .maybeSingle()
  if (existing_error) throw existing_error

  const current = (existing as store_order_row | null) ?? null
  if (!current || current.status === 'pending' || current.status === 'pending_capacity' || current.status === 'failed') {
    return null
  }
  if (current.status === 'refunded') {
    return current
  }

  const { data, error } = await get_supabase()
    .from('store_orders')
    .update({ status: 'refunded', updated_at: new Date().toISOString() })
    .eq('account_id', account_id)
    .eq('order_ref', order_ref)
    .eq('status', 'completed')
    .select()
    .maybeSingle()

  if (error) throw error
  if (data) return data as store_order_row

  const { data: replay, error: replay_error } = await sb
    .from('store_orders')
    .select('*')
    .eq('account_id', account_id)
    .eq('order_ref', order_ref)
    .maybeSingle()
  if (replay_error) throw replay_error

  const replayed = (replay as store_order_row | null) ?? null
  return replayed?.status === 'refunded'
    ? replayed
    : null

}

/**
 * @description mark a still-open order failed (gateway said the charge won't happen: declined / expired /
 *   cancelled). only flips pending / pending_capacity → failed so a paid or refunded order is never
 *   downgraded. gives the owner's Sales log a clear terminal state instead of a forever-'pending' row.
 * @param {string} account_id
 * @param {string} order_ref
 * @returns {Promise<void>}
 */
export async function store_order_fail_by_ref(account_id: string, order_ref: string): Promise<void> {

  await get_supabase()
    .from('store_orders')
    .update({ status: 'failed', updated_at: new Date().toISOString() })
    .eq('account_id', account_id)
    .eq('order_ref', order_ref)
    .in('status', ['pending', 'pending_capacity'])

}

/**
 * @description completed order by opaque claim token — the public claim page.
 * @param {string} claim_token
 * @returns {Promise<store_order_row | null>}
 */
export async function store_order_by_claim_token(claim_token: string): Promise<store_order_row | null> {

  const { data, error } = await get_supabase()
    .from('store_orders')
    .select('*')
    .eq('claim_token', claim_token)
    .maybeSingle()

  if (error || !data) return null
  return data as store_order_row

}

/**
 * @description recent orders for an account (Sales view), newest first.
 * @param {string} account_id
 * @param {number} [limit=50]
 * @returns {Promise<store_order_row[]>}
 */
export async function store_orders_by_account(account_id: string, limit = 50): Promise<store_order_row[]> {

  const { data, error } = await get_supabase()
    .from('store_orders')
    .select('*')
    .eq('account_id', account_id)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw error
  return (data ?? []) as store_order_row[]

}

/**
 * @description revoke a minted key on refund. claimed keys use the same session fence as dashboard
 *   hard deletion; unclaimed keys are removed from unused_keys. throws on database failure so a signed
 *   gateway delivery can retry instead of acknowledging an incomplete revocation.
 * @param {string} key
 * @param {string} project_id
 * @returns {Promise<store_minted_key_revocation>}
 */
export async function store_revoke_minted_key(

  key       : string,
  project_id: string,

): Promise<store_minted_key_revocation> {

  let claimed = await users_dal.user_by_key(project_id, key)
  let fence: Awaited<ReturnType<typeof users_dal.user_delete_with_session_expiry>> | null = null

  if (claimed) {
    fence = await users_dal.user_delete_with_session_expiry(claimed.id, project_id)
  }

  const { data: unused, error: unused_error } = await get_supabase()
    .from('unused_keys')
    .delete()
    .eq('key', key)
    .eq('project_id', project_id)
    .select('key')
  if (unused_error) throw unused_error

  // - A claim can race an unclaimed-key delete; fence a user that appeared after the first lookup. - \\
  if (!claimed) {
    claimed = await users_dal.user_by_key(project_id, key)
    if (claimed) {
      fence = await users_dal.user_delete_with_session_expiry(claimed.id, project_id)
    }
  }

  return {
    claimed_user_id: claimed?.id ?? null,
    claimed_deleted: fence?.deleted ?? false,
    unused_deleted : Array.isArray(unused) && unused.length > 0,
    expired_count  : fence?.expired_count ?? 0,
    session_ids    : fence?.session_ids ?? [],
  }

}

/**
 * @description count orders (in the given statuses) for an account.
 * @param {string} account_id
 * @param {store_order_status[]} statuses
 * @param {boolean} [is_test] - restrict to test or to real orders; omit to count both
 * @returns {Promise<number>}
 */
export async function store_orders_count_by_account(account_id: string, statuses: store_order_status[], is_test?: boolean): Promise<number> {

  // - without the column there is nothing to separate: a test-only count is empty, and every other - \\
  // - count reverts to counting all orders rather than reporting a false zero.                      - \\
  const filter = is_test !== undefined && await __has_is_test_column()
  if (is_test === true && !filter) return 0

  const query = get_supabase()
    .from('store_orders')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', account_id)
    .in('status', statuses)

  const { count, error } = filter ? await query.eq('is_test', is_test) : await query

  if (error) throw error
  return count ?? 0

}
