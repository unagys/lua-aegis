import type { Metadata }            from 'next'
import { MarketingPricingPage }     from '@/components/marketing/pricing_page'
import { MarketingFooterMini }      from '@/components/marketing/footer_mini'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

// - dedicated `/pricing` route — reference-styled pricing layout (cards + comparison table) + the  - \\
// -  shared FAQ + footer. the marketing layout's <MarketingNavbar /> is the header here (this route   - \\
// -  is in __DEV_TOPBAR_HIDDEN_PREFIXES so the dashboard Topbar bails).                                 - \\

export const metadata: Metadata = {
  title      : 'Pricing',
  description: 'Simple plans for Lua Aegis — pick the tier that fits your script, scale up anytime.',
  alternates : { canonical: 'https://luaegis.net/pricing' },
}

export default function PricingPage() {

  return (
    <main className="pt-28 sm:pt-32">
      <MarketingPricingPage />
      <MarketingFooterMini />
    </main>
  )

}
