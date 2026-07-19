// - single source of truth for per-plan limits + gate helpers. all controllers / UI - \\
// - components that need to enforce or display plan limits import from here.          - \\
import type { account_plan } from '@/models'

export interface plan_limit_row {
  active_keys        : number   // - Infinity for max - \\
  obfuscations_mo    : number
  scripts            : number
  projects           : number
  checkpoints        : number   // - 0 for free (feature locked); Infinity for max - \\
  ffa_mode           : boolean
  registered_visitors: number   // - reward funnel visitor cap. 0 for free. - \\
  api_access         : boolean  // - can mint + use developer API tokens. false for free/starter. - \\
  api_rate_per_window: number   // - per-account REST API ceiling per 20s window. 0 = no access; Infinity = max. - \\
  max_script_versions: number   // - version-history snapshots kept per script (ring buffer). 0 for free. - \\
  executions_mo      : number   // - script executions allowed per UTC month. 10k for free; Infinity for paid. - \\
}

export const PLAN_LIMITS: Record<account_plan, plan_limit_row> = {
  // - free is the ENTRY tier. downgraded launch allowances: metered obfuscation (5/mo), small key +   - \\
  // - script caps, and a 10k execution/month ceiling. paid tiers lift these. new sign-ups land here.  - \\
  free: {
    active_keys        : 50,
    obfuscations_mo    : 5,
    scripts            : 2,
    projects           : 1,
    checkpoints        : 15,
    ffa_mode           : false,
    registered_visitors: 125_000,
    api_access         : false,
    api_rate_per_window: 0,
    max_script_versions: 3,
    executions_mo      : 10_000,
  },
  starter: {
    active_keys        : 500,
    obfuscations_mo    : Infinity,
    scripts            : 4,
    projects           : 1,
    checkpoints        : 15,
    ffa_mode           : false,
    registered_visitors: 125_000,
    api_access         : false,
    api_rate_per_window: 0,
    max_script_versions: 3,
    executions_mo      : Infinity,
  },
  pro: {
    active_keys        : 2_000,
    obfuscations_mo    : Infinity,
    scripts            : 10,
    projects           : 5,
    checkpoints        : 50,
    ffa_mode           : true,
    registered_visitors: 200_000,
    api_access         : true,
    api_rate_per_window: 60,
    max_script_versions: 5,
    executions_mo      : Infinity,
  },
  pro_plus: {
    active_keys        : 15_000,
    obfuscations_mo    : Infinity,
    scripts            : 25,
    projects           : 15,
    checkpoints        : 70,
    ffa_mode           : true,
    registered_visitors: 200_000,
    api_access         : true,
    api_rate_per_window: 120,
    max_script_versions: 7,
    executions_mo      : Infinity,
  },
  max: {
    active_keys        : 150_000,
    obfuscations_mo    : Infinity,
    scripts            : Infinity,
    projects           : Infinity,
    checkpoints        : Infinity,
    ffa_mode           : true,
    registered_visitors: 200_000,
    api_access         : true,
    api_rate_per_window: Infinity,
    max_script_versions: 15,
    executions_mo      : Infinity,
  },
}

// - tier rank used by is_at_least. free < starter < pro < pro_plus < max - \\
const __PLAN_RANK: Record<account_plan, number> = {
  free    : 0,
  starter : 1,
  pro     : 2,
  pro_plus: 3,
  max     : 4,
}

// - relative "value" of each plan, used by the downgrade carryover calc in /redeem.        - \\
// - currently mirrors the rank but lives as its own constant so pricing-driven tweaks      - \\
// - (e.g. starter=1, pro=2.5, pro_plus=4, max=7) don't require touching the rank logic.    - \\
// - free=0 keeps the ratio well-defined when downgrading from a paid plan to free          - \\
// - (Math.max(0, ...) clamp in the controller covers div-by-zero).                          - \\
const __PLAN_VALUE: Record<account_plan, number> = {
  free    : 0,
  starter : 1,
  pro     : 2,
  pro_plus: 3,
  max     : 4,
}

/**
 * @description true when `have` is at the same tier or higher than `need`
 * @param {account_plan} have - the user's current plan
 * @param {account_plan} need - the minimum plan required
 * @returns {boolean}
 */
export function is_at_least(have: account_plan, need: account_plan): boolean {

  return __PLAN_RANK[have] >= __PLAN_RANK[need]

}

/**
 * @description numeric rank of a plan. free=0, max=4. used to detect downgrades on /redeem.
 * @param {account_plan} plan
 * @returns {number}
 */
export function plan_rank(plan: account_plan): number {

  return __PLAN_RANK[plan] ?? 0

}

/**
 * @description relative value of a plan, used to scale carryover days when a user downgrades.
 *   ratio = plan_value(new) / plan_value(current). e.g. max→pro = 2/4 = 0.5 → user keeps 50%
 *   of the remaining days on the lower tier.
 * @param {account_plan} plan
 * @returns {number}
 */
export function plan_value(plan: account_plan): number {

  return __PLAN_VALUE[plan] ?? 0

}

/**
 * @description whether the given plan can toggle FFA mode on a script
 * @param {account_plan} plan
 * @returns {boolean}
 */
export function plan_allows_ffa(plan: account_plan): boolean {

  return PLAN_LIMITS[plan].ffa_mode

}

/**
 * @description checkpoint cap per reward for the given plan. Infinity for max.
 * @param {account_plan} plan
 * @returns {number}
 */
export function plan_checkpoint_cap(plan: account_plan): number {

  return PLAN_LIMITS[plan].checkpoints

}

/**
 * @description registered-visitor cap for the given plan. 0 for free.
 * @param {account_plan} plan
 * @returns {number}
 */
export function plan_registered_visitors_cap(plan: account_plan): number {

  return PLAN_LIMITS[plan].registered_visitors

}

/**
 * @description active-keys cap (claimed users + unclaimed keys) for the given plan. Infinity for max.
 * @param {account_plan} plan
 * @returns {number}
 */
export function plan_active_keys_cap(plan: account_plan): number {

  return PLAN_LIMITS[plan].active_keys

}

/**
 * @description script-execution cap per UTC month for the given plan. 10k for free; Infinity for paid.
 *   NOTE: not yet enforced in the loader auth hot-path — this exposes the ceiling for display + future
 *   metering. exec_count is already tracked per project/month in analytics_monthly.
 * @param {account_plan} plan
 * @returns {number}
 */
export function plan_executions_cap(plan: account_plan): number {

  return PLAN_LIMITS[plan].executions_mo

}

/**
 * @description obfuscation cap for the given plan. 0 for free (locked), Infinity for every paid plan.
 * @param {account_plan} plan
 * @returns {number}
 */
export function plan_obfuscations_cap(plan: account_plan): number {

  return PLAN_LIMITS[plan].obfuscations_mo

}

/**
 * @description whether the plan can mint + use developer REST API tokens. false for free/starter.
 * @param {account_plan} plan
 * @returns {boolean}
 */
export function plan_has_api(plan: account_plan): boolean {

  return PLAN_LIMITS[plan].api_access

}

/**
 * @description per-account REST API request ceiling per 20s window. 0 = no access; Infinity = no limit (max).
 * @param {account_plan} plan
 * @returns {number}
 */
export function plan_api_rate_per_window(plan: account_plan): number {

  return PLAN_LIMITS[plan].api_rate_per_window

}

/**
 * @description max version-history snapshots kept per script (ring buffer cap). 0 for free.
 * @param {account_plan} plan
 * @returns {number}
 */
export function plan_max_script_versions(plan: account_plan): number {

  return PLAN_LIMITS[plan].max_script_versions

}

/**
 * @description display label for the plan ('Starter' / 'Pro' / 'Pro+' / 'Max' / 'Free')
 * @param {account_plan} plan
 * @returns {string}
 */
export function plan_label(plan: account_plan): string {

  switch (plan) {
    case 'free'    : return 'Free'
    case 'starter' : return 'Starter'
    case 'pro'     : return 'Pro'
    case 'pro_plus': return 'Pro+'
    case 'max'     : return 'Max'
  }

}
