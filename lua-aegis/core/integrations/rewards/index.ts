import type { provider_adapter } from '@core/integrations/rewards/types'
import type { reward_provider }  from '@/models/idx/rewards.models'

import { linkvertise } from '@core/integrations/rewards/providers/linkvertise'
import { workink     } from '@core/integrations/rewards/providers/workink'
import { lootlabs    } from '@core/integrations/rewards/providers/lootlabs'
import { shrtfly    } from '@core/integrations/rewards/providers/shrtfly'
import { shrinkearn } from '@core/integrations/rewards/providers/shrinkearn'
import { rinku      } from '@core/integrations/rewards/providers/rinku'
import { lockr      } from '@core/integrations/rewards/providers/lockr'
import { bstshrt    } from '@core/integrations/rewards/providers/bstshrt'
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
  'ShrinkEarn' : shrinkearn,
  'Rinku.pro'  : rinku,
  'Lockr.so'   : lockr,
  'BstShrt'    : bstshrt,
  'Demo'       : demo,
}

/**
 * @description fetch the adapter for a given provider id, or null if the id is unknown.
 *   never throws — callers decide whether an unknown provider is fatal.
 * @param {string} provider
 * @returns {provider_adapter | null}
 */
export function get_provider_adapter(provider: string): provider_adapter | null {

  return __PROVIDER_ADAPTERS[provider as reward_provider] ?? null

}

export type { provider_adapter }
