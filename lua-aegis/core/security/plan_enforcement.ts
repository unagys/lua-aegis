import { NextResponse }                        from 'next/server'
import * as models                            from '@/models'
import type { account_plan }                  from '@/models'
import { plan_active_keys_cap,
         plan_obfuscations_cap }              from '@/lib/plan_limits'
import * as account_registry                  from '@core/database/dal/account_registry'
import { users_count_by_owner }               from '@core/database/dal/users'
import { unused_count_by_owner }              from '@core/database/dal/unused_keys'
import { account_try_consume_obfuscation,
         account_refund_obfuscation,
         account_try_consume_keys,
         account_release_keys }               from '@core/database/dal/accounts'

// - shared per-plan limit enforcement. controllers pass owner_id; these gates resolve the plan and   - \\
// - count/consume internally. PUBLIC paths (reward funnel, loader serve) intentionally do NOT call    - \\
// - these — gating them would reject end-users.                                                       - \\

export interface keys_capacity_result {
  allowed: boolean
  current: number
  cap    : number
}

export interface keys_consume_result {
  allowed: boolean
  cap    : number          // - integer cap, or Infinity for unlimited plans - \\
}

/**
 * @description resolve an account's plan, defaulting to 'free' when the account row is missing.
 * @param {string} owner_id
 * @returns {Promise<account_plan>}
 */
async function __resolve_plan(owner_id: string): Promise<account_plan> {

  return (await account_registry.registry_by_uuid(owner_id))?.plan ?? 'free'

}

/**
 * @description standard 402 response for a request blocked by a per-plan limit. mirrors
 *   account_access.plan_expired_response so clients branch on one envelope.
 * @param {string} message
 * @param {Record<string, string>} [hdrs]
 * @returns {NextResponse}
 */
export function plan_limit_response(message: string, hdrs?: Record<string, string>): NextResponse {

  return NextResponse.json(models.err_response(message, 'UPGRADE_REQUIRED'), { status: 402, headers: hdrs })

}

/**
 * @description READ-ONLY display helper — returns the account's current active-key count and cap.
 *   NON-ATOMIC: do NOT use this to gate inserts (use try_consume_keys instead, which atomically
 *   reserves slots inside a row-level lock). this exists so the dashboard "you've used X/Y" UI
 *   can render a fresh count without going through the consume path.
 * @param {string} owner_id
 * @param {number} adding - how many keys/users this request would create
 * @returns {Promise<keys_capacity_result>}
 */
export async function keys_capacity(owner_id: string, adding: number): Promise<keys_capacity_result> {

  const cap = plan_active_keys_cap(await __resolve_plan(owner_id))
  if (cap === Infinity) return { allowed: true, current: 0, cap }

  const [users, unused] = await Promise.all([
    users_count_by_owner(owner_id),
    unused_count_by_owner(owner_id),
  ])
  const current = users + unused

  return { allowed: current + adding <= cap, current, cap }

}

/**
 * @description atomically reserve `count` active-key slots for the account. closes the TOCTOU race
 *   in the old keys_capacity-then-insert pattern: N concurrent callers can no longer each pass the
 *   count check and collectively exceed the cap. backed by migration 080's
 *   account_try_consume_keys RPC which holds a SELECT ... FOR UPDATE lock on the accounts row.
 *   IMPORTANT: caller MUST call release_keys on insert failure to refund the slots.
 * @param {string} owner_id
 * @param {number} count - how many key slots to reserve
 * @returns {Promise<keys_consume_result>}
 */
export async function try_consume_keys(owner_id: string, count: number): Promise<keys_consume_result> {

  const cap = plan_active_keys_cap(await __resolve_plan(owner_id))
  if (cap === Infinity) return { allowed: true, cap }

  const __cap_int = Number.isFinite(cap) ? Math.floor(cap) : 0
  const allowed   = await account_try_consume_keys(owner_id, count, __cap_int)
  return { allowed, cap }

}

/**
 * @description best-effort release of N previously-consumed active-key slots, for an insert that
 *   failed after consume succeeded — OR for a key deletion. never throws (floors at 0 server-side
 *   and swallows errors here so audit logging never blocks the caller).
 * @param {string} owner_id
 * @param {number} count
 * @returns {Promise<void>}
 */
export async function release_keys(owner_id: string, count: number): Promise<void> {

  if (count <= 0) return

  await account_release_keys(owner_id, count).catch((e) => {
    console.log('[ - PLAN_ENFORCEMENT - ] keys release failed:', (e as Error).message, '| owner:', owner_id, '| count:', count)
  })

}

/**
 * @description atomically consume one monthly obfuscation slot. returns true when allowed (or when the
 *   plan is unlimited), false when the monthly cap is already reached.
 * @param {string} owner_id
 * @returns {Promise<boolean>}
 */
export async function try_consume_obfuscation(owner_id: string): Promise<boolean> {

  const cap = plan_obfuscations_cap(await __resolve_plan(owner_id))
  if (cap === Infinity) return true

  return account_try_consume_obfuscation(owner_id, cap)

}

/**
 * @description best-effort refund of one obfuscation slot, for an obfuscation that failed after the
 *   slot was consumed. never throws.
 * @param {string} owner_id
 * @returns {Promise<void>}
 */
export async function refund_obfuscation(owner_id: string): Promise<void> {

  await account_refund_obfuscation(owner_id).catch((e) => {
    console.log('[ - PLAN_ENFORCEMENT - ] obfuscation refund failed:', (e as Error).message, '| owner:', owner_id)
  })

}
