import type { provider_adapter } from '@core/integrations/rewards/types'

// - stub: ShrinkEarn adapter not yet implemented. - \\

export const shrinkearn: provider_adapter = {

  id: 'shrinkearn',

  build_redirect_url(cp) {

    return cp.url

  },

  async verify_completion() {

    console.log('[ - REWARDS - ] shrinkearn adapter not yet implemented')
    return false

  },

}
