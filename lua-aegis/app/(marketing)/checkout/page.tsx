import type { Metadata }           from 'next'
import { __MarketingCheckoutPage } from '@/components/marketing/__checkout_page'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

export const metadata: Metadata = {
  title      : 'Checkout',
  description: 'Review Lua Aegis services, current plan pricing, inclusions, and the secure checkout path.',
  alternates : { canonical: 'https://luaegis.net/checkout' },
}

/**BEGIN render checkout route */
export default function __CheckoutPage() {

  return <__MarketingCheckoutPage />

}
