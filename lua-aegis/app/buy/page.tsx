// - /buy — the plan-purchase surface. full-bleed login-styled checkout; unauthenticated visitors    - \\
// - connect Discord first, then continue to the plan picker.                                         - \\
import { Suspense }    from 'react'
import { BuyCheckout } from './_buy_checkout'

/**
 * @description /buy page — wraps the checkout in Suspense (it reads search params for the PayPal
 *   return handoff).
 * @returns {JSX.Element}
 */
export default function BuyPage() {
  return (
    <Suspense fallback={null}>
      <BuyCheckout />
    </Suspense>
  )
}
