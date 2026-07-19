import { NextResponse }                        from 'next/server'
import * as models                            from '@/models'
import type { account_plan }                  from '@/models'
import { plan_active_keys_cap,
         plan_obfuscations_cap,
         plan_registered_visitors_cap,
         plan_executions_cap,
         PLAN_LIMITS }                        from '@/lib/plan_limits'
import * as account_registry                  from '@core/database/dal/account_registry'
import { users_count_by_owner }               from '@core/database/dal/users'
import { unused_count_by_owner }              from '@core/database/dal/unused_keys'
import { projects_count_by_owner,
         scripts_active_count_by_owner,
         project_owner_id }                   from '@core/database/dal/projects'
import { clicks_count_this_month_by_owner }   from '@core/database/dal/reward_clicks'
import { account_try_consume_obfuscation,
         account_refund_obfuscation,
         account_try_consume_execution,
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

// - postgres int max. used as an "always-allow" cap for unlimited plans so the atomic consume RPC  - \\
// - still records +1 to obf_count (usage tracking) while its `count >= cap` reject can never trip.  - \\
const __unlimited_obf_cap = 2_147_483_647

/**
 * @description atomically consume one monthly obfuscation slot. returns true when allowed, false when
 *   the monthly cap is already reached. unlimited plans always return true but STILL record +1 to
 *   obf_count, so usage is tracked even when there's no cap.
 * @param {string} owner_id
 * @returns {Promise<boolean>}
 */
export async function try_consume_obfuscation(owner_id: string): Promise<boolean> {

  const cap = plan_obfuscations_cap(await __resolve_plan(owner_id))

  // - unlimited: never reject, but still bump obf_count via the same atomic RPC (effectively-infinite - \\
  // - cap so the reject branch can't fire). best-effort — a counter-write failure must NOT block an    - \\
  // - unlimited plan's obfuscation, so swallow + log and allow.                                        - \\
  if (cap === Infinity) {
    await account_try_consume_obfuscation(owner_id, __unlimited_obf_cap).catch((e) => {
      console.log('[ - PLAN_ENFORCEMENT - ] unlimited obf count failed:', (e as Error).message, '| owner:', owner_id)
    })
    return true
  }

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

export interface exec_consume_result {
  allowed: boolean
  cap    : number   // - integer monthly cap, or Infinity for unlimited (paid) plans - \\
}

/**
 * @description atomically consume one monthly EXECUTION slot for the OWNER of `project_id`, enforcing
 *   PLAN_LIMITS[plan].executions_mo. called on the v9 /start hot-path (once per script run).
 *   - paid plans (cap = Infinity): allowed immediately with NO counter RPC (keeps the hot-path cheap).
 *   - free plan: atomically consumes a slot; allowed=false once the monthly cap is reached.
 *   FAIL-OPEN: any resolution / DB error → allowed:true. a transient infra blip must NEVER block a
 *   legitimate execution — the cap is a soft business limit, not a security gate.
 * @param {string | null} project_id - the executing script's project (from the session)
 * @returns {Promise<exec_consume_result>}
 */
export async function try_consume_execution(project_id: string | null): Promise<exec_consume_result> {

  if (!project_id) return { allowed: true, cap: Infinity }

  try {
    const owner_id = await project_owner_id(project_id)
    if (!owner_id) return { allowed: true, cap: Infinity }

    const cap = plan_executions_cap(await __resolve_plan(owner_id))
    if (cap === Infinity) return { allowed: true, cap }   // - paid: skip the per-execution RPC entirely - \\

    const __cap_int = Number.isFinite(cap) ? Math.floor(cap) : 0
    const allowed   = await account_try_consume_execution(owner_id, __cap_int)
    return { allowed, cap }
  } catch (e) {
    console.log('[ - PLAN_ENFORCEMENT - ] exec consume failed (fail-open):', (e as Error).message, '| project:', project_id)
    return { allowed: true, cap: Infinity }
  }

}

export interface capacity_check {
  allowed: boolean
  current: number
  cap    : number
}

/**
 * @description NON-ATOMIC capacity check for active projects (per-account cap from
 *   PLAN_LIMITS[plan].projects). counts existing projects and rejects if adding `adding` more
 *   would exceed the cap. Unlike try_consume_keys (atomic via RPC), this is a count-and-check —
 *   acceptable because project creation is a human-paced UI action (no bulk-create endpoint), and
 *   the worst-case race window lets a user create cap+1 projects from concurrent tabs (~ms wide).
 *   no DB column counter to maintain; the projects table itself is the source of truth.
 * @param {string} owner_id
 * @param {number} adding - how many projects this request would create (typically 1)
 * @returns {Promise<capacity_check>}
 */
export async function projects_capacity(owner_id: string, adding: number = 1): Promise<capacity_check> {

  const plan    = (await account_registry.registry_by_uuid(owner_id))?.plan ?? 'free'
  const cap     = PLAN_LIMITS[plan].projects
  if (cap === Infinity) return { allowed: true, current: 0, cap }

  const current = await projects_count_by_owner(owner_id)
  return { allowed: current + adding <= cap, current, cap }

}

/**
 * @description NON-ATOMIC capacity check for active scripts (per-account cap from
 *   PLAN_LIMITS[plan].scripts). counts active scripts ACROSS all owner's projects, rejects if
 *   adding `adding` more would exceed cap. same race-tolerance reasoning as projects_capacity.
 * @param {string} owner_id
 * @param {number} adding - how many scripts this request would create
 * @returns {Promise<capacity_check>}
 */
export async function scripts_capacity(owner_id: string, adding: number = 1): Promise<capacity_check> {

  const plan    = (await account_registry.registry_by_uuid(owner_id))?.plan ?? 'free'
  const cap     = PLAN_LIMITS[plan].scripts
  if (cap === Infinity) return { allowed: true, current: 0, cap }

  const current = await scripts_active_count_by_owner(owner_id)
  return { allowed: current + adding <= cap, current, cap }

}

/**
 * @description NON-ATOMIC capacity check for monthly registered visitors (per-account cap from
 *   PLAN_LIMITS[plan].registered_visitors). counts reward_clicks rows tied to owner's rewards
 *   started in the current UTC month, rejects if adding `adding` more would exceed cap.
 *
 *   trade-off: this is HARD-ENFORCED at the funnel intake (handle_start). when an owner hits
 *   their monthly visitor budget, NEW visitors clicking their reward URL see a "reward
 *   unavailable" error instead of being able to complete the funnel — strong upgrade incentive
 *   for the owner but a UX cliff for visitors who happened to click after the cap. starter plan
 *   = 125k visitors/mo, paid plans = 200k.
 * @param {string} owner_id
 * @param {number} adding
 * @returns {Promise<capacity_check>}
 */
export async function visitors_capacity(owner_id: string, adding: number = 1): Promise<capacity_check> {

  const plan    = (await account_registry.registry_by_uuid(owner_id))?.plan ?? 'free'
  const cap     = plan_registered_visitors_cap(plan)
  if (cap === Infinity) return { allowed: true, current: 0, cap }
  if (cap === 0)        return { allowed: false, current: 0, cap }   // - cap=0 means feature locked for this plan tier - \\

  const current = await clicks_count_this_month_by_owner(owner_id)
  return { allowed: current + adding <= cap, current, cap }

}
