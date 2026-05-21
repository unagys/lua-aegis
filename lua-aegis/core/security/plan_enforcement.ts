import { NextResponse }                        from 'next/server'
import * as models                            from '@/models'
import type { account_plan }                  from '@/models'
import { plan_active_keys_cap,
         plan_obfuscations_cap }              from '@/lib/plan_limits'
import * as account_registry                  from '@core/database/dal/account_registry'
import { users_count_by_owner }               from '@core/database/dal/users'
import { unused_count_by_owner }              from '@core/database/dal/unused_keys'
import { account_try_consume_obfuscation,
         account_refund_obfuscation }         from '@core/database/dal/accounts'

// - shared per-plan limit enforcement. controllers pass owner_id; these gates resolve the plan and   - \\
// - count/consume internally. PUBLIC paths (reward funnel, loader serve) intentionally do NOT call    - \\
// - these — gating them would reject end-users.                                                       - \\

export interface keys_capacity_result {
  allowed: boolean
  current: number
  cap    : number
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
 * @description whether the account can add `adding` more keys/users under its plan's active-keys cap.
 *   active keys = claimed users + unclaimed keys across the account's projects.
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
