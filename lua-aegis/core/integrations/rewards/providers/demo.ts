import type { provider_adapter } from '@core/integrations/rewards/types'
import { verdict }               from '@core/integrations/rewards/types'

// - Demo provider — DEV-ONLY. skips the third-party ad hop entirely. visitor's browser is        - \\
// - redirected straight to our /ads/callback URL, so the flow advances without anybody having    - \\
// - to watch a real ad. verify_completion always returns true (trust the redirect).               - \\
// -                                                                                                 - \\
// - usage: pick "Demo" as the checkpoint's provider. the cp.url field can be left empty (or set    - \\
// - to anything). when /step runs, build_redirect_url ignores cp.url and returns a relative path    - \\
// - to /ads/callback/<reward.start_token>/<cp.finish_token>. the redirect() helper in the           - \\
// - controller absolutizes the path against the incoming Host header, so this works on LAN / dev /  - \\
// - prod alike without any extra env wiring.                                                          - \\
// -                                                                                                    - \\
// - obviously DO NOT ship a real reward with this provider — it gives anyone a free key.              - \\
// - keep it for internal smoke testing only.                                                            - \\

interface demo_config {
  reward_start_token?: string
}

export const demo: provider_adapter = {

  id: 'demo',

  build_redirect_url(cp, _click_token, config) {

    const start_token = (config as demo_config).reward_start_token ?? ''
    if (!start_token || !cp.finish_token) {
      // - misconfigured. fall back to cp.url so the visitor at least doesn't 500. caller will - \\
      // - typically see an empty URL → browser does nothing and the flow stalls.                - \\
      return cp.url || '/'
    }
    // - relative path; the controller's redirect() helper absolutizes against the Host header. - \\
    return `/ads/callback/${start_token}/${cp.finish_token}`

  },

  async verify_completion(/* click_token, returned_hash, config */) {

    // - always pass. when anti_bypass=true on the cp, this still returns true, so adapter-gate - \\
    // - flows complete instantly. when anti_bypass=false, the controller doesn't even call us.  - \\
    return verdict('verified')

  },

}
