import type { provider_adapter,
              selftest_check,
              selftest_result,
              verify_result,
              verify_status }    from '@core/integrations/rewards/types'
import type { reward_provider }  from '@/models/idx/rewards.models'
import { check_provider_link_host } from '@core/integrations/rewards/link_host'

import { linkvertise } from '@core/integrations/rewards/providers/linkvertise'
import { workink     } from '@core/integrations/rewards/providers/workink'
import { lootlabs    } from '@core/integrations/rewards/providers/lootlabs'
import { shrtfly    } from '@core/integrations/rewards/providers/shrtfly'
import { shortjambo } from '@core/integrations/rewards/providers/shortjambo'
import { cutyio     } from '@core/integrations/rewards/providers/cutyio'
import { shrinkearn } from '@core/integrations/rewards/providers/shrinkearn'
import { lockr      } from '@core/integrations/rewards/providers/lockr'
import { demo       } from '@core/integrations/rewards/providers/demo'

// - provider adapter registry. keys MUST match the reward_provider union in           - \\
// - models/idx/rewards.models.ts so a checkpoint row's `provider` field can index here - \\
// - directly. when adding a new provider:                                              - \\
// -   1. add a file under providers/                                                   - \\
// -   2. add an entry below                                                            - \\
// -   3. extend the reward_provider union                                              - \\
// -   4. extend the UI's __provider_options at app/(dashboard)/rewards/page.tsx        - \\

export const __PROVIDER_ADAPTERS: Record<reward_provider, provider_adapter> = {
  'Linkvertise': linkvertise,
  'Work.ink'   : workink,
  'Lootlabs'   : lootlabs,
  'Shrtfly'    : shrtfly,
  'ShortJambo' : shortjambo,
  'Cuty.io'    : cutyio,
  'ShrinkEarn' : shrinkearn,
  'Lockr.so'   : lockr,
  'Demo'       : demo,
}

// - retired providers. their adapters never had a working verify_completion, so every visitor walking - \\
// - one ended up 'blocked' with no diagnostic. they are gone from the type union and the dashboard,   - \\
// - but historical checkpoint rows may still carry these strings — callers use this set to answer     - \\
// - PROVIDER_RETIRED (a fixable owner problem) instead of a generic unknown-provider 500.             - \\
const __retired_providers: readonly string[] = ['Rinku.pro', 'BstShrt'] as const

/**
 * @description whether a stored provider id belongs to a retired integration.
 * @param {string} provider
 * @returns {boolean}
 */
export function is_retired_provider(provider: string): boolean {

  return __retired_providers.includes(provider)

}

export { check_provider_link_host }

/**
 * @description fetch the adapter for a given provider id, or null if the id is unknown.
 *   never throws — callers decide whether an unknown provider is fatal.
 * @param {string} provider
 * @returns {provider_adapter | null}
 */
export function get_provider_adapter(provider: string): provider_adapter | null {

  // - the Demo adapter auto-approves every visitor (no third-party ad hop) — it exists only for   - \\
  // - local smoke tests. refuse to resolve it in production so a reward accidentally left on       - \\
  // - 'Demo' can never hand out free keys on a live deploy. /p + /callback both null-check this.    - \\
  if (provider === 'Demo' && process.env.NODE_ENV === 'production') return null

  return __PROVIDER_ADAPTERS[provider as reward_provider] ?? null

}

export type { provider_adapter, selftest_check, selftest_result, verify_result, verify_status }
