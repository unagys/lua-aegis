import type { provider_adapter } from '@core/integrations/rewards/types'

// - stub: Shrtfly adapter not yet implemented. checkpoints using this provider can be created  - \\
// - in the admin UI but verify_completion returns false, so no keys flow through until the     - \\
// - real adapter lands.                                                                         - \\

export const shrtfly: provider_adapter = {

  id: 'shrtfly',

  build_redirect_url(cp) {

    return cp.url

  },

  async verify_completion() {

    console.log('[ - REWARDS - ] shrtfly adapter not yet implemented')
    return false

  },

}
