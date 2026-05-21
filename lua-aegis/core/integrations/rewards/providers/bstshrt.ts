import type { provider_adapter } from '@core/integrations/rewards/types'

// - stub: BstShrt adapter not yet implemented. - \\

export const bstshrt: provider_adapter = {

  id: 'bstshrt',

  build_redirect_url(cp) {

    return cp.url

  },

  async verify_completion() {

    console.log('[ - REWARDS - ] bstshrt adapter not yet implemented')
    return false

  },

}
