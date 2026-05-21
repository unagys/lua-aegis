import { get_supabase }          from '@core/database/supabase'
import type { invite_code_row } from '@/models/db'
import type { account_plan }    from '@/models'

// - invite_codes DAL - \\
// - plan_type mapping: 1 = starter, 2 = pro, 3 = pro_plus, 4 = max - \\

// - full alphanumeric alphabet for code generation (62 chars) - \\
const __alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

/**
 * @description map numeric plan_type to account_plan string
 * @param {1 | 2 | 3 | 4} plan_type
 * @returns {account_plan}
 */
export function plan_type_to_str(plan_type: 1 | 2 | 3 | 4): account_plan {

  if (plan_type === 1) return 'starter'
  if (plan_type === 2) return 'pro'
  if (plan_type === 3) return 'pro_plus'
  return 'max'

}

/**
 * @description generate a cryptographically random alphanumeric code of `n` chars
 * @param {number} n
 * @returns {string}
 */
export function gen_code(n: number): string {

  const arr = crypto.getRandomValues(new Uint8Array(n))
  return Array.from(arr).map(b => __alpha[b % __alpha.length]).join('')

}

/**
 * @description insert a new invite code
 * @param {{ invite_code, plan_type, created_by, duration_days? }} params
 * @returns {Promise<invite_code_row>}
 */
export async function invite_code_create(params: {
  invite_code  : string
  plan_type    : 1 | 2 | 3 | 4
  created_by   : string
  duration_days?: number
}): Promise<invite_code_row> {

  const { data, error } = await get_supabase()
    .from('invite_codes')
    .insert({
      invite_code  : params.invite_code,
      plan_type    : params.plan_type,
      created_by   : params.created_by,
      created_at   : Math.floor(Date.now() / 1000),
      used         : false,
      used_by      : null,
      duration_days: params.duration_days ?? 30,
    })
    .select()
    .single()

  if (error) throw error
  return data

}

/**
 * @description validate an invite code and return its details without consuming it.
 *   Returns { row_uuid, plan, created_by } if valid, null if not found or already used.
 * @param {string} code - raw code as entered by the user
 * @returns {Promise<{ row_uuid: string; plan: account_plan; created_by: string; expiry_date_unix: number } | null>}
 */
export async function invite_code_peek(code: string): Promise<{
  row_uuid        : string
  plan            : account_plan
  created_by      : string
  expiry_date_unix: number
} | null> {

  const normalized = code.trim().toUpperCase()

  const { data, error } = await get_supabase()
    .from('invite_codes')
    .select('uuid, plan_type, created_by, duration_days')
    .eq('invite_code', normalized)
    .eq('used', false)
    .maybeSingle()

  if (error || !data) return null

  const plan         = plan_type_to_str(data.plan_type as 1 | 2 | 3 | 4)
  const duration_sec = (((data as any).duration_days as number | undefined) ?? 30) * 24 * 60 * 60

  return {
    row_uuid        : data.uuid       as string,
    plan,
    created_by      : data.created_by as string,
    expiry_date_unix: Math.floor(Date.now() / 1000) + duration_sec,
  }

}

/**
 * @description check if an invite code is valid (not used) without consuming it.
 *   Returns the row uuid if valid, null if not found or already used.
 * @param {string} code - raw code as entered by the user
 * @returns {Promise<string | null>} row uuid or null
 */
export async function invite_code_check(code: string): Promise<string | null> {

  const result = await invite_code_peek(code)
  return result?.row_uuid ?? null

}

/**
 * @description mark an invite code as used after account creation.
 *   Must be called with the row uuid returned by invite_code_peek/invite_code_check.
 * @param {string} row_uuid  - uuid from invite_code_peek
 * @param {string} used_by   - account uuid of the newly created account
 * @returns {Promise<boolean>} true if updated successfully
 */
export async function invite_code_use(row_uuid: string, used_by: string): Promise<boolean> {

  const now = Math.floor(Date.now() / 1000)

  // - try with used_at first (migration 003); fall back without if column missing - \\  
  const { error } = await get_supabase()
    .from('invite_codes')
    .update({ used: true, used_by, used_at: now })
    .eq('uuid', row_uuid)
    .eq('used', false)

  if (!error) return true

  // - column likely missing — retry without used_at - \\
  const { error: err2 } = await get_supabase()
    .from('invite_codes')
    .update({ used: true, used_by })
    .eq('uuid', row_uuid)
    .eq('used', false)

  return !err2

}

/**
 * @description atomically claim an invite code as USED in a single SQL update.
 *   the WHERE used=false clause makes this race-safe: two concurrent calls with
 *   the same code resolve such that only one returns the row data — the other
 *   gets null. used_by is set to a placeholder; call invite_code_set_used_by
 *   afterwards to fill in the real account uuid.
 * @param {string} code - raw code as entered by the user
 * @returns {Promise<{ row_uuid: string; plan: account_plan; created_by: string; expiry_date_unix: number } | null>}
 */
export async function invite_code_claim_atomic(code: string): Promise<{
  row_uuid        : string
  plan            : account_plan
  created_by      : string
  expiry_date_unix: number
} | null> {

  const normalized = code.trim().toUpperCase()
  const now        = Math.floor(Date.now() / 1000)

  // - update-with-returning is atomic; row only flips to used=true once - \\
  const { data, error } = await get_supabase()
    .from('invite_codes')
    .update({ used: true, used_by: null, used_at: now })
    .eq('invite_code', normalized)
    .eq('used', false)
    .select('uuid, plan_type, created_by, duration_days')
    .maybeSingle()

  if (error || !data) {
    // - retry without used_at column for older schemas - \\
    const { data: d2, error: e2 } = await get_supabase()
      .from('invite_codes')
      .update({ used: true, used_by: null })
      .eq('invite_code', normalized)
      .eq('used', false)
      .select('uuid, plan_type, created_by, duration_days')
      .maybeSingle()
    if (e2 || !d2) return null
    const plan         = plan_type_to_str(d2.plan_type as 1 | 2 | 3 | 4)
    const duration_sec = (((d2 as any).duration_days as number | undefined) ?? 30) * 24 * 60 * 60
    return {
      row_uuid        : d2.uuid       as string,
      plan,
      created_by      : d2.created_by as string,
      expiry_date_unix: now + duration_sec,
    }
  }

  const plan         = plan_type_to_str(data.plan_type as 1 | 2 | 3 | 4)
  const duration_sec = (((data as any).duration_days as number | undefined) ?? 30) * 24 * 60 * 60

  return {
    row_uuid        : data.uuid       as string,
    plan,
    created_by      : data.created_by as string,
    expiry_date_unix: now + duration_sec,
  }

}

/**
 * @description fill in the used_by field after the account uuid is known.
 *   safe to call after invite_code_claim_atomic; never re-opens the row.
 * @param {string} row_uuid
 * @param {string} used_by - account uuid
 * @returns {Promise<void>}
 */
export async function invite_code_set_used_by(row_uuid: string, used_by: string): Promise<void> {

  await get_supabase()
    .from('invite_codes')
    .update({ used_by })
    .eq('uuid', row_uuid)

}

/**
 * @description validate and consume an invite code in one step — for account redeem flow.
 *   Returns { plan, created_by } on success, null if invalid or already used.
 * @param {string} code    - raw code as entered by the user
 * @param {string} used_by - account uuid of the redeemer
 * @returns {Promise<{ plan: account_plan; created_by: string; expiry_date_unix: number } | null>}
 */
export async function invite_code_redeem(code: string, used_by: string): Promise<{ plan: account_plan; created_by: string; expiry_date_unix: number } | null> {

  const normalized = code.trim().toUpperCase()
  const now        = Math.floor(Date.now() / 1000)

  // - SECURITY: single atomic UPDATE-RETURNING. previous SELECT-then-UPDATE let two concurrent  - \\
  // - callers both see used=false at SELECT; the loser's UPDATE matched zero rows but supabase   - \\
  // - returns no error on zero-row updates, so the function returned success for BOTH callers     - \\
  // - and a one-time invite redeemed twice. Postgres serialises the row update here, so the      - \\
  // - second caller's `.eq('used', false)` matches nothing and `.maybeSingle()` returns null.     - \\
  const { data, error } = await get_supabase()
    .from('invite_codes')
    .update({ used: true, used_by, used_at: now })
    .eq('invite_code', normalized)
    .eq('used', false)
    .select('uuid, plan_type, created_by, duration_days')
    .maybeSingle()

  if (error || !data) {
    // - retry without used_at column for older schemas - \\
    const { data: d2, error: e2 } = await get_supabase()
      .from('invite_codes')
      .update({ used: true, used_by })
      .eq('invite_code', normalized)
      .eq('used', false)
      .select('uuid, plan_type, created_by, duration_days')
      .maybeSingle()
    if (e2 || !d2) return null
    const plan         = plan_type_to_str(d2.plan_type as 1 | 2 | 3 | 4)
    const duration_sec = (((d2 as any).duration_days as number | undefined) ?? 30) * 24 * 60 * 60
    return {
      plan,
      created_by      : d2.created_by as string,
      expiry_date_unix: now + duration_sec,
    }
  }

  const plan         = plan_type_to_str(data.plan_type as 1 | 2 | 3 | 4)
  const duration_sec = (((data as any).duration_days as number | undefined) ?? 30) * 24 * 60 * 60

  return {
    plan,
    created_by      : data.created_by as string,
    expiry_date_unix: now + duration_sec,
  }

}

