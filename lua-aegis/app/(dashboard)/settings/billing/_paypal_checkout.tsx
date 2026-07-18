'use client'

// - billing-tab upgrade card → routes to the login-styled /buy page, where the                        - \\
// - tier picker AND the PayPal result screen (success / error / cancelled) both live. PayPal redirects - \\
// - back to the pricing page, so no return handling is needed on this tab.                             - \\
import { useRouter }            from 'next/navigation'
import { useSettingsContext }   from '../_context'
import { Card }                 from '@hui-component/card'
import { Button }               from '@hui-component/button'

/**
 * @description card on the billing tab that sends the user to the login-styled pricing page.
 * @returns {JSX.Element}
 */
export function PaypalUpgradeCard() {

  const router      = useRouter()
  const { account } = useSettingsContext()
  const is_paid     = !!account && account.plan !== 'free'

  return (
    <Card>
      <div className="px-5 py-5 flex flex-row items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[14px] font-medium tracking-tight text-foreground/85 mb-1">
            {is_paid ? 'Manage your plan' : 'Upgrade your plan'}
          </p>
          <p className="text-[12px] text-foreground/35 leading-relaxed max-w-xs">
            Pick a tier and pay securely with PayPal — one-time or subscription.
          </p>
        </div>
        <Button
          size     ="sm"
          className="shrink-0"
          onPress  ={() => router.push('/buy')}
        >
          {is_paid ? 'Change plan' : 'View plans'}
        </Button>
      </div>
    </Card>
  )

}
