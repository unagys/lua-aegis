import type { provider_adapter, selftest_result } from '@core/integrations/rewards/types'
import { verdict }               from '@core/integrations/rewards/types'
import { probe_locker_link,
         probe_provider_host }   from '@core/integrations/rewards/providers/_trust_redirect'

// - Lockr (lockr.so / lockr.net) adapter. trust-the-redirect model.                                  - \\
// -                                                                                                    - \\
// - Lockr's REST API (https://lockr.net/api/v1/lockers) only exposes Create / Edit / Delete locker     - \\
// - endpoints with Bearer-token auth. It has NO postback URL, NO tracking parameters                    - \\
// - (sub_id / puid / custom_data), and NO completion verification endpoint. After a visitor finishes a   - \\
// - locker Lockr redirects to whatever `target` URL the owner set on lockr.net, plain — no signature,     - \\
// - no token appended. Verified against the documentation surface the owner shared on 2026-05-18.          - \\
// -                                                                                                          - \\
// - INTEGRATION MODEL · matches Linkvertise / Work.ink / Shrtfly · manual setup:                              - \\
// -   1. Owner creates a locker on lockr.net themselves and sets `target` to our                                - \\
// -      /ads/callback/<reward.start_token>/<checkpoint.finish_token> URL.                                       - \\
// -   2. Owner pastes the locker's public URL into the checkpoint's `url` field in our dashboard.                 - \\
// -   3. build_redirect_url returns cp.url unchanged — Lockr has no query params we'd attach.                       - \\
// -                                                                                                                  - \\
// - ANTI-BYPASS · lua-aegis is the verification provider for Lockr because Lockr has none.                            - \\
// - The 8 always-on userscript_defense probes (sv-time-min · sv-session-window · sv-ip-binding ·                       - \\
// - sv-vis-binding · sv-header-consistency · sv-replay · sv-completion-idempotency · sv-hmac) run BEFORE                - \\
// - the adapter inside handle_callback_opaque · v3.rewards_public.controller.ts:764. Direct-hit attempts that              - \\
// - skipped the locker fail those probes (no /step roundtrip → fails sv-session-window / sv-time-min · IP                   - \\
// - rotated mid-flow → fails sv-ip-binding). verify_completion here intentionally returns true — there's                       - \\
// - nothing meaningful for it to verify against Lockr's API, and the gate that matters fired upstream.                          - \\

export const lockr: provider_adapter = {

  id: 'lockr',

  build_redirect_url(cp) {

    return cp.url

  },

  async verify_completion() {

    // - no Lockr API to verify against · trust-the-redirect. real anti-bypass enforcement happens   - \\
    // - upstream via the always-on userscript_defense evaluator. returning true here is intentional, - \\
    // - not a stub.                                                                                   - \\
    return verdict('verified')

  },

  async selftest(cp): Promise<selftest_result> {

    const checks = [
      probe_provider_host(cp.provider, cp.url),
      await probe_locker_link(cp.provider, cp.url),
      {
        id    : 'verification',
        label : 'Completion verification',
        status: 'warn' as const,
        detail: 'Lockr exposes no verification API. Completions are protected by the built-in bypass probes and the minimum-time floor only.',
      },
    ]

    return { ok: checks.every(c => c.status === 'pass'), checks }

  },

}
