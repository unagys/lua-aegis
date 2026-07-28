import { MarketingHero }                                from '@/components/marketing/hero'
import { MarketingTelemetrySection }                    from '@/components/marketing/telemetry_section'
import { MarketingManagementSection }                   from '@/components/marketing/management_section'
import { MarketingUsersSection }                        from '@/components/marketing/users_section'
import { MarketingAdRewardSection }                     from '@/components/marketing/ad_reward_section'
import { MarketingStorefrontSection }                   from '@/components/marketing/storefront_section'
import { MarketingInviteSection }                       from '@/components/marketing/invite_section'
import { MarketingAnalyticsSection }                    from '@/components/marketing/analytics_section'
import { MarketingSecuritySection }                     from '@/components/marketing/security_section'
import { MarketingPricingSection }                      from '@/components/marketing/pricing_section'
import { MarketingFAQSection }                          from '@/components/marketing/faq_section'
import { MarketingFooter }                              from '@/components/marketing/footer'
import { ScrollEnterWrapper }                           from '@/components/marketing/scroll_transition'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

// - marketing landing page at `/` (root). dashboard moved to `/dashboard`. signed-in users still see  - \\
// - the marketing surface here — no auto-redirect into the app, by design.                            - \\
// - the persistent dashboard <Topbar /> (mounted by TopbarProvider in app/layout.tsx) renders the      - \\
// - top nav for this page too — no marketing-specific nav.                                              - \\
// - the analytics → pricing handoff is wrapped in ScrollExit/ScrollEnter so the transition reads as     - \\
// -  a tab switch driven by scroll: analytics fades + drifts up while pricing rises into place.          - \\

export default function MarketingLanding() {

  return (
    <main>
      <MarketingHero />
      <MarketingTelemetrySection />
      <MarketingManagementSection />
      <MarketingUsersSection />
      <MarketingAdRewardSection />
      <MarketingStorefrontSection />
      <MarketingInviteSection />
      <MarketingAnalyticsSection />
      <MarketingSecuritySection />
      <ScrollEnterWrapper>
        <MarketingPricingSection />
      </ScrollEnterWrapper>
      <MarketingFAQSection />
      <MarketingFooter />
    </main>
  )

}
