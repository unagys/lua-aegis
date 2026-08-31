'use client'

// - inert visual repro of the Sales tab (app/(dashboard)/marketplace/sales/page.tsx) for the marketing - \\
// -  Storefront composite. the real tab pulls the order log behind a session, so this rebuilds the      - \\
// -  headline counters + order table with fixed rows on the genuine HeroUI Card and Table. dark-locked. - \\
// -  this surface exists to show money that already landed, so the statuses are mixed on purpose — a    - \\
// -  log that is uniformly green reads as staged.                                                       - \\
import { Cart3, Wallet, ClockCircle } from '@solar-icons/react'
import { Card }                       from '@hui-component/card'
import { Table }                      from '@hui-component/table'
import { cn }                         from '@/lib/utils'

type status = 'completed' | 'pending' | 'refunded'

// - chip palette lifted from the real Sales tab so the repro and the product cannot drift apart. - \\
const __style: Record<status, string> = {
  completed: 'bg-emerald-500/15 text-emerald-400',
  pending  : 'bg-foreground/[0.08] text-foreground/45',
  refunded : 'bg-red-500/15 text-red-400',
}
const __label: Record<status, string> = {
  completed: 'Paid', pending: 'Pending', refunded: 'Refunded',
}

const __orders: { id: string; tier: string; ref: string; gateway: string; buyer: string; amount: string; status: status; source: 'checkout' | 'promo'; when: string }[] = [
  { id: 'o1', tier: '30 Days',  ref: 'a91c4f2e', gateway: 'Stripe',   buyer: 'ravenbyte',    amount: 'Rp129.000', status: 'completed', source: 'checkout', when: 'just now' },
  { id: 'o2', tier: 'Lifetime', ref: '7d0b13aa', gateway: 'PayPal',   buyer: 'kaizo.dev',    amount: 'Rp389.000', status: 'completed', source: 'promo',    when: '4m ago'   },
  { id: 'o3', tier: '7 Days',   ref: 'c2e88f51', gateway: 'Midtrans', buyer: 'nullpointer',  amount: 'Rp49.000',  status: 'completed', source: 'checkout', when: '18m ago'  },
  { id: 'o4', tier: '30 Days',  ref: '5fa4c907', gateway: 'Stripe',   buyer: 'syn32crypt',   amount: 'Rp129.000', status: 'pending',   source: 'checkout', when: '31m ago'  },
]

const __stats = [
  { label: 'Revenue', value: 'Rp20.800.000', icon: <Wallet size={18} weight="Linear" /> },
  { label: 'Paid',    value: '163',          icon: <Cart3 size={18} weight="Linear" /> },
  { label: 'Pending', value: '2',            icon: <ClockCircle size={18} weight="Linear" /> },
]

/**
 * @description one headline counter cell — icon, value, label — matching the real Sales tab's Stat card.
 * @param {{ label: string; value: string; icon: React.ReactNode }} props the figure, its label and glyph
 * @returns {JSX.Element}
 */
function Stat({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {

  return (
    <Card>
      <div className="flex items-center gap-3 px-4 py-3.5">
        <div className="text-foreground/40">{icon}</div>
        <div>
          <p className="text-lg font-semibold leading-none text-foreground/85 tabular-nums">{value}</p>
          <p className="mt-1 text-xs text-foreground/40">{label}</p>
        </div>
      </div>
    </Card>
  )

}

/**
 * @description inert reproduction of the Sales tab for the marketing composite — revenue counters plus
 *   a short order log with gateway, amount and status per row.
 * @returns {JSX.Element}
 */
export function StorefrontPreviewSales() {

  return (
    // - opaque panel, not a bare stack: this surface OVERLAPS the checkout behind it, and loose text on - \\
    // -  a transparent background would read as two pages printed on top of each other.                  - \\
    <div className="dark w-[1000px] space-y-3 rounded-[28px] bg-background p-5 text-foreground ring-1 ring-white/10 shadow-[0_40px_120px_-30px_rgba(0,0,0,0.85)]">

      <div>
        <p className="text-[15px] font-normal text-foreground/95" style={{ letterSpacing: '-0.2px' }}>Sales</p>
        <p className="mt-0.5 text-[12px] text-foreground/40">Every order across your store, with the gateway reference attached.</p>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {__stats.map(s => <Stat key={s.label} {...s} />)}
      </div>

      <Card>
        <Card.Content className="p-0">
          <Table>
            <Table.ScrollContainer>
              <Table.Content aria-label="Sales">
              <Table.Header>
                <Table.Column id="tier" isRowHeader className="whitespace-nowrap">Tier</Table.Column>
                <Table.Column id="ref"                className="whitespace-nowrap">Ref</Table.Column>
                <Table.Column id="gateway"            className="whitespace-nowrap">Gateway</Table.Column>
                <Table.Column id="buyer"              className="whitespace-nowrap">Buyer</Table.Column>
                <Table.Column id="amount"             className="whitespace-nowrap">Amount</Table.Column>
                <Table.Column id="status"             className="whitespace-nowrap">Status</Table.Column>
                <Table.Column id="when"               className="whitespace-nowrap">When</Table.Column>
              </Table.Header>
              <Table.Body>
                {__orders.map(o => (
                  <Table.Row key={o.id} id={o.id}>
                    <Table.Cell>
                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-medium text-foreground">{o.tier}</span>
                        {o.source === 'promo' && <span className="shrink-0 rounded-full bg-violet-500/15 px-1.5 py-0.5 text-[10px] text-violet-400">Promo</span>}
                      </div>
                    </Table.Cell>
                    <Table.Cell><code className="font-mono text-[11.5px] text-foreground/45">#{o.ref}</code></Table.Cell>
                    <Table.Cell><span className="text-[12px] text-foreground/45">{o.gateway}</span></Table.Cell>
                    <Table.Cell><code className="font-mono text-[11.5px] text-foreground/45">{o.buyer}</code></Table.Cell>
                    <Table.Cell><span className="whitespace-nowrap text-[12px] text-foreground/60">{o.amount}</span></Table.Cell>
                    <Table.Cell>
                      <span className={cn('whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none', __style[o.status])}>{__label[o.status]}</span>
                    </Table.Cell>
                    <Table.Cell><span className="whitespace-nowrap text-[12px] text-foreground/45">{o.when}</span></Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
              </Table.Content>
            </Table.ScrollContainer>
          </Table>
        </Card.Content>
      </Card>

    </div>
  )

}
