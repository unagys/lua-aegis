import type { provider_adapter } from '@core/integrations/rewards/types'

// - stub: Rinku.pro adapter not yet implemented. - \\

export const rinku: provider_adapter = {

  id: 'rinku',

  build_redirect_url(cp) {

    return cp.url

  },

  async verify_completion() {

    console.log('[ - REWARDS - ] rinku.pro adapter not yet implemented')
    return false

  },

}
