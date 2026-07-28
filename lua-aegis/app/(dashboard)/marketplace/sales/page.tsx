'use client'

// - Sales tab: headline counts + the full order log across the account's store. every order shows —      - \\
// - paid, pending, capacity-parked, failed (declined/expired/cancelled) or refunded — with its short ref - \\
// - + gateway so the owner can match a row to a gateway transaction when a buyer reports a problem.      - \\

import { useEffect, useMemo, useState } from 'react'
import { Cart3, ClockCircle,
         Wallet, DangerTriangle,
         Bill }                       from '@solar-icons/react'
import { Card }                       from '@hui-component/card'
import { Table }                      from '@hui-component/table'
import { Skeleton }                   from '@hui-component/skeleton'
import { cn }                         from '@/lib/utils'
import { SectionHeader,
         TabHeaderSkeleton,
         TableSkeleton,
         type skeleton_column }       from '../_components'

type status = 'pending' | 'completed' | 'pending_capacity' | 'refunded' | 'failed'

interface order {
  id: string; order_ref: string; gateway: string | null; label: string | null; buyer_discord_id: string | null
  amount_cents: number | null; currency: string | null; status: status; source: 'checkout' | 'promo'
  is_test: boolean
  created_at: string; updated_at: string
}

interface overview {
  stats : { sales: number; pending: number; failed: number; revenue_cents: number; revenue_by_currency?: Record<string, number>; test_sales?: number }
  orders: order[]
}

// - zero-decimal currencies store the whole amount in amount_cents. - \\
const __zero = new Set(['IDR', 'JPY', 'KRW', 'VND'])

function fmt_amount(cents: number, ccy: string | null): string {
  const c = (ccy ?? 'USD').toUpperCase()
  const v = __zero.has(c) ? String(cents) : (cents / 100).toFixed(2)
  return `${v} ${c}`
}

function fmt_revenue(by_currency: Record<string, number> | undefined, fallback_cents: number): string {
  const entries = Object.entries(by_currency ?? {})
  if (entries.length === 0) return fallback_cents > 0 ? `$${(fallback_cents / 100).toFixed(2)}` : '0'
  return entries.map(([ccy, cents]) => fmt_amount(cents, ccy)).join(' + ')
}

const __style: Record<status, string> = {
  completed       : 'bg-emerald-500/15 text-emerald-400',
  pending         : 'bg-foreground/[0.08] text-foreground/45',
  pending_capacity: 'bg-amber-500/15 text-amber-400',
  refunded        : 'bg-red-500/15 text-red-400',
  failed          : 'bg-red-500/15 text-red-400',
}
const __label: Record<status, string> = {
  completed: 'Paid', pending: 'Pending', pending_capacity: 'Capacity full', refunded: 'Refunded', failed: 'Failed',
}

// - the owner's log filters. keeps a busy store from being a wall of noise. - \\
type filter = 'all' | 'paid' | 'pending' | 'issues' | 'test'
const __filters: { key: filter; label: string }[] = [
  { key: 'all',     label: 'All' },
  { key: 'paid',    label: 'Paid' },
  { key: 'pending', label: 'Pending' },
  { key: 'issues',  label: 'Issues' },
  { key: 'test',    label: 'Test' },
]
// - pending_capacity belongs with the issues, not with pending: the buyer already paid and got no key    - \\
// - because the plan's key cap was full. it needs the owner to act, so it must not read as 'just waiting'. - \\
// - the headline counters and the revenue figure ignore test orders, so the status filters do too:       - \\
// - a rehearsal appearing under 'Paid' would contradict the number right above it.                        - \\
function in_filter(f: filter, o: order): boolean {
  if (f === 'test')    return o.is_test
  if (f === 'all')     return true
  if (o.is_test)       return false
  if (f === 'paid')    return o.status === 'completed'
  if (f === 'pending') return o.status === 'pending'
  return o.status === 'failed' || o.status === 'refunded' || o.status === 'pending_capacity'
}

function fmt_when(iso: string): string {
  try {
    const then = new Date(iso).getTime()
    const secs = Math.max(0, Math.floor((Date.now() - then) / 1000))
    if (secs < 60)    return 'just now'
    if (secs < 3600)  return `${Math.floor(secs / 60)}m ago`
    if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`
    if (secs < 604800) return `${Math.floor(secs / 86400)}d ago`
    return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
  } catch { return iso }
}

function Stat({ label, value, icon, tone }: { label: string; value: string; icon: React.ReactNode; tone?: 'danger' }) {
  return (
    <Card>
      <div className="px-4 py-3.5 flex items-center gap-3">
        <div className={tone === 'danger' ? 'text-red-400/70' : 'text-foreground/40'}>{icon}</div>
        <div>
          <p className="text-lg font-semibold text-foreground/85 leading-none">{value}</p>
          <p className="text-xs text-foreground/40 mt-1">{label}</p>
        </div>
      </div>
    </Card>
  )
}

const __title    = 'Sales'
const __subtitle = 'Every order across your store — paid, pending, failed or refunded — so nothing slips by. Amounts reflect what your processor reported.'

// - same glyph the sidebar uses for this tab. - \\
const __icon = <Bill size={16} color="currentColor" weight="Bold" />

const __skeleton_columns: skeleton_column[] = [
  { id: 'tier',    label: 'Tier',    cell: 'h-3.5 w-28 rounded' },
  { id: 'ref',     label: 'Ref',     cell: 'h-3 w-20 rounded' },
  { id: 'gateway', label: 'Gateway', cell: 'h-3 w-16 rounded' },
  { id: 'buyer',   label: 'Buyer',   cell: 'h-3 w-28 rounded' },
  { id: 'amount',  label: 'Amount',  cell: 'h-3 w-20 rounded' },
  { id: 'status',  label: 'Status',  cell: 'h-4 w-14 rounded-full' },
  { id: 'when',    label: 'When',    cell: 'h-3 w-16 rounded' },
]

/**
 * @description loading view for the Sales tab — mirrors the header, the four headline counters, the
 *   status filter and the order log.
 * @returns {JSX.Element}
 */
function SalesSkeleton() {

  return (
    <div className="space-y-5">

      <TabHeaderSkeleton icon={__icon} title={__title} subtitle={__subtitle} />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i}>
            <div className="px-4 py-3.5 flex items-center gap-3">
              <Skeleton className="size-[18px] rounded-md shrink-0" />
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-10 rounded" />
                <Skeleton className="h-3 w-14 rounded" />
              </div>
            </div>
          </Card>
        ))}
      </div>

      <div className="flex items-center gap-1.5">
        {__filters.map(f => (
          <Skeleton key={f.key} className="h-7 w-16 rounded-full" />
        ))}
      </div>

      <TableSkeleton label="Sales" columns={__skeleton_columns} />

    </div>
  )

}

export default function SalesTab() {

  const [loading, set_loading] = useState(true)
  const [data,    set_data]    = useState<overview | null>(null)
  const [filter,  set_filter]  = useState<filter>('all')

  useEffect(() => {
    fetch('/api/v3/store/overview')
      .then(r => r.json())
      .then(json => { if (json.success) set_data(json.data as overview) })
      .catch(() => {})
      .finally(() => set_loading(false))
  }, [])

  const stats  = data?.stats  ?? { sales: 0, pending: 0, failed: 0, revenue_cents: 0 }
  const orders = data?.orders ?? []
  const shown  = useMemo(() => orders.filter(o => in_filter(filter, o)), [orders, filter])
  const tests  = stats.test_sales ?? 0

  if (loading) return <SalesSkeleton />

  return (
    <div className="space-y-5">
      <SectionHeader icon={__icon} title={__title} subtitle={__subtitle} />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Stat label="Paid"    value={String(stats.sales)}   icon={<Cart3 size={18} color="currentColor" weight="Bold" />} />
        <Stat label="Pending" value={String(stats.pending)} icon={<ClockCircle size={18} color="currentColor" weight="Bold" />} />
        <Stat label="Issues"  value={String(stats.failed)}  icon={<DangerTriangle size={18} color="currentColor" weight="Bold" />} tone={stats.failed > 0 ? 'danger' : undefined} />
        <Stat label="Revenue" value={fmt_revenue(stats.revenue_by_currency, stats.revenue_cents)} icon={<Wallet size={18} color="currentColor" weight="Bold" />} />
      </div>

      {/* - the counters above exclude test orders; saying so beats an owner wondering why their sandbox - */}
      {/* - purchase never moved the revenue figure. - */}
      {tests > 0 && (
        <p className="text-[12px] text-foreground/40">
          {tests} test {tests === 1 ? 'order is' : 'orders are'} excluded from these counts — open the Test filter to see them.
        </p>
      )}

      {/* - status filter — always horizontal - */}
      <div className="flex items-center gap-1.5">
        {__filters.map(f => (
          <button
            key      ={f.key}
            onClick  ={() => set_filter(f.key)}
            className={cn('text-xs font-medium px-3 py-1.5 rounded-full transition-colors',
              filter === f.key ? 'bg-foreground/[0.1] text-foreground/85' : 'text-foreground/45 hover:bg-foreground/[0.04]')}
          >
            {f.label}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <Card><div className="px-4 py-8 text-center text-sm text-foreground/40">{orders.length === 0 ? 'No orders yet.' : 'Nothing in this view.'}</div></Card>
      ) : (
        <Card>
          <Card.Content className="p-0">
            <Table>
              <Table.ScrollContainer>
                <Table.Content aria-label="Sales">
                  <Table.Header>
                    <Table.Column id="tier"    isRowHeader className="whitespace-nowrap">Tier</Table.Column>
                    <Table.Column id="ref"                 className="whitespace-nowrap">Ref</Table.Column>
                    <Table.Column id="gateway"             className="whitespace-nowrap">Gateway</Table.Column>
                    <Table.Column id="buyer"               className="whitespace-nowrap">Buyer</Table.Column>
                    <Table.Column id="amount"              className="whitespace-nowrap">Amount</Table.Column>
                    <Table.Column id="status"              className="whitespace-nowrap">Status</Table.Column>
                    <Table.Column id="when"                className="whitespace-nowrap">When</Table.Column>
                  </Table.Header>
                  <Table.Body>
                    {shown.map(o => (
                      <Table.Row key={o.id} id={o.id}>
                        <Table.Cell>
                          <div className="flex items-center gap-2">
                            <span className="text-[13.5px] font-medium text-foreground">{o.label ?? 'Tier'}</span>
                            {o.is_test && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-400 shrink-0">Test</span>}
                            {o.source === 'promo' && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-violet-500/15 text-violet-400 shrink-0">Promo</span>}
                          </div>
                        </Table.Cell>
                        <Table.Cell>
                          <code className="text-[11.5px] text-foreground/45 font-mono">#{o.order_ref.slice(0, 8)}</code>
                        </Table.Cell>
                        <Table.Cell>
                          <span className="text-[12px] text-foreground/45">{o.gateway ?? '—'}</span>
                        </Table.Cell>
                        <Table.Cell>
                          {o.buyer_discord_id
                            ? <code className="text-[11.5px] text-foreground/45 font-mono">{o.buyer_discord_id}</code>
                            : <span className="text-[12px] text-foreground/25">—</span>}
                        </Table.Cell>
                        <Table.Cell>
                          <span className="text-[12px] text-foreground/60 whitespace-nowrap">
                            {o.amount_cents != null && o.amount_cents > 0 ? fmt_amount(o.amount_cents, o.currency) : '—'}
                          </span>
                        </Table.Cell>
                        <Table.Cell>
                          <span className={cn('text-[10px] px-1.5 py-0.5 rounded-full font-medium leading-none whitespace-nowrap', __style[o.status])}>{__label[o.status]}</span>
                        </Table.Cell>
                        <Table.Cell>
                          <span className="text-[12px] text-foreground/45 whitespace-nowrap">{fmt_when(o.created_at)}</span>
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table.Content>
              </Table.ScrollContainer>
            </Table>
          </Card.Content>
        </Card>
      )}
    </div>
  )

}
