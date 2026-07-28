'use client'

// - inert visual repro of the storefront Payments tab (app/(dashboard)/marketplace/storefront/payments) - \\
// -  for the marketing Storefront composite. deliberately small and low-density: the point of this      - \\
// -  surface is a single reassurance — the buyer pays the seller's own gateway account, so nobody is     - \\
// -  sitting on the seller's money. a dense table would bury that. dark-locked, no network.              - \\
import { ShieldCheck }  from '@solar-icons/react'
import { Card }         from '@hui-component/card'
import { cn }           from '@/lib/utils'

// - two connected, two not: an all-green list reads like a mockup, and the greyed rows also show that - \\
// -  the seller picks their own processor rather than being handed one.                                - \\
const __gateways = [
  { name: 'Stripe',   connected: true,  note: 'Cards · Apple Pay' },
  { name: 'PayPal',   connected: true,  note: 'Balance · Cards'   },
  { name: 'Midtrans', connected: false, note: 'IDR only'          },
  { name: 'Xendit',   connected: false, note: 'IDR · PHP'         },
]

/**
 * @description inert reproduction of the storefront Payments tab for the marketing composite — the
 *   seller's connected gateways plus the payout guarantee that the platform never holds their funds.
 * @returns {JSX.Element}
 */
export function StorefrontPreviewPayments() {

  return (
    <div className="dark w-[400px] text-foreground">

      <Card>
        <Card.Content className="p-0">

          <div className="px-4 pb-3 pt-4">
            <p className="text-[15px] font-normal text-foreground/95" style={{ letterSpacing: '-0.2px' }}>Payments</p>
            <p className="mt-0.5 text-[12px] text-foreground/40">Buyers pay your own gateway account.</p>
          </div>

          <div className="border-t border-separator">
            {__gateways.map(g => (
              <div key={g.name} className="flex items-center justify-between border-b border-separator px-4 py-2.5 last:border-b-0">
                <div>
                  <p className="text-[13px] font-medium text-foreground/85">{g.name}</p>
                  <p className="text-[11px] text-foreground/35">{g.note}</p>
                </div>
                <span
                  className={cn(
                    'whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none',
                    g.connected ? 'bg-emerald-500/15 text-emerald-400' : 'bg-foreground/[0.08] text-foreground/40',
                  )}
                >
                  {g.connected ? 'Connected' : 'Not connected'}
                </span>
              </div>
            ))}
          </div>

          <div className="flex items-start gap-2 border-t border-separator px-4 py-3">
            <ShieldCheck size={15} weight="Linear" className="mt-px shrink-0 text-emerald-400/70" />
            <p className="text-[11.5px] leading-[1.45] text-foreground/45">
              Payouts land in your account on your processor&rsquo;s own schedule. Lua Aegis never holds your money.
            </p>
          </div>

        </Card.Content>
      </Card>

    </div>
  )

}
