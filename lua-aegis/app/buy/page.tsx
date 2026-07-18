// - /buy — the plan-purchase surface. full-bleed login-styled checkout; auth is enforced by          - \\
// - middleware (redirects to /login when there's no session cookie).                                  - \\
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
