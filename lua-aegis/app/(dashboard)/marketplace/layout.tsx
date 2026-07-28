'use client'

// - Marketplace gate — the storefront is a paid feature, so every tab under /marketplace renders the - \\
// - upgrade card instead of its page when the ACTIVE workspace's plan can't sell. gating here keeps  - \\
// - the child layouts from mounting and firing their fetches, which the API would 402 anyway.        - \\

import { Lock }                from '@solar-icons/react'
import { Card }                from '@hui-component/card'
import { Skeleton }            from '@hui-component/skeleton'
import { useWorkspace }        from '@/components/layout/workspace_provider'
import { plan_has_marketplace } from '@/lib/plan_limits'
import { SectionHeader }       from './_components'

const __title    = 'Marketplace'
const __subtitle = 'Sell access to your scripts through your own payment gateway.'

/**
 * @description gate the Marketplace tabs behind a marketplace-capable plan.
 * @param {{ children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
export default function MarketplaceLayout({ children }: { children: React.ReactNode }) {

  const { active, is_loading } = useWorkspace()

  // - hold the page back until the workspace resolves: rendering children first would let a free - \\
  // - workspace flash the real tab before the gate closes.                                        - \\
  if (is_loading || !active) {
    return (
      <div className="w-full space-y-6">
        <SectionHeader title={__title} subtitle={__subtitle} />
        <Skeleton className="h-64 w-full rounded-3xl" />
      </div>
    )
  }

  if (!plan_has_marketplace(active.plan)) {
    return (
      <div className="w-full space-y-6">
        <SectionHeader title={__title} subtitle={__subtitle} />
        <Card>
          <Card.Content className="flex flex-col items-center justify-center gap-4 py-16">
            <div className="flex items-center justify-center w-12 h-12 rounded-2xl bg-foreground/[0.04]">
              <Lock size={22} color="currentColor" className="text-foreground/20" />
            </div>
            <div className="text-center">
              <p className="text-sm font-medium text-foreground/50">Marketplace is a paid feature</p>
              <p className="text-xs text-foreground/25 mt-1">Upgrade to the Pro plan to open a storefront and sell access to your scripts.</p>
            </div>
          </Card.Content>
        </Card>
      </div>
    )
  }

  return <>{children}</>

}
