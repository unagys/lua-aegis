'use client'

import { useCallback, useEffect, useState } from 'react'
import { ShieldCheck, Wallet, DangerTriangle } from '@solar-icons/react'
import { Card }          from '@hui-component/card'
import { Button }        from '@hui-component/button'
import { Separator }     from '@hui-component/separator'
import { Skeleton }      from '@hui-component/skeleton'
import { toast }         from '@hui-component/toast'
import { csrf_fetch }    from '@/lib/utils'
import type { referral_affiliate_row,
              referral_commission_row,
              referral_payout_row } from '@/models/db'

interface operator_queue {
  affiliates : Omit<referral_affiliate_row, 'payout_email_encrypted' | 'payout_email_hash'>[]
  commissions: referral_commission_row[]
  payouts    : (Omit<referral_payout_row, 'destination_email_encrypted' | 'destination_email_hash'> & {
    destination_email: string | null
  })[]
}

/**
 * @description operator affiliate application, risk quarantine, and payout queue.
 * @returns {JSX.Element}
 */
export default function AffiliateOperatorPage() {

  const [queue, set_queue]     = useState<operator_queue | null>(null)
  const [loading, set_loading] = useState(true)
  const [acting, set_acting]   = useState<string | null>(null)
  const [provider_refs, set_provider_refs] = useState<Record<string, string>>({})
  const [review_notes, set_review_notes]   = useState<Record<string, string>>({})

  const load = useCallback(() => {
    set_loading(true)
    fetch('/api/v3/sync/affiliate')
      .then(response => response.ok ? response.json() : null)
      .then(body => set_queue(body?.data ?? null))
      .catch(() => set_queue(null))
      .finally(() => set_loading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const mutate = async (key: string, body: Record<string, unknown>) => {
    set_acting(key)
    try {
      const response = await csrf_fetch('/api/v3/sync/affiliate', {
        method : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify(body),
      })
      const result = await response.json().catch(() => null)
      if (!response.ok) throw new Error(result?.error ?? 'Action rejected')
      toast.success('Affiliate queue updated')
      load()
    } catch (error) {
      toast.danger((error as Error).message)
    } finally {
      set_acting(null)
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-center gap-2.5"><ShieldCheck size={16} weight="Bold" className="text-foreground/45" /><h1 className="text-[15px] font-medium text-foreground/80">Affiliate operations</h1></div>
        <p className="mt-1.5 pl-6.5 text-[12px] leading-relaxed text-foreground/35">Review applications, release quarantined commission, and settle manual PayPal payouts.</p>
      </div>

      {loading ? <Skeleton className="h-48 w-full rounded-xl" /> : !queue ? (
        <Card><Card.Content><p className="py-8 text-center text-[12px] text-foreground/35">Could not load the operator queue.</p></Card.Content></Card>
      ) : (
        <>
          <QueueCard title="Affiliate accounts" icon={<ShieldCheck size={14} weight="Bold" />} empty="No affiliate accounts need review.">
            {queue.affiliates.map(item => (
              <div key={item.account_id} className="rounded-lg border border-foreground/[0.08] p-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><p className="text-[12.5px] font-medium text-foreground/75">{item.account_id}</p><p className="mt-1 text-[11px] text-foreground/35">{item.status.replace('_', ' ')} · {item.primary_channel ?? 'No channel'} · {item.source_url ?? 'No source URL'}</p></div>
                  <div className="flex flex-wrap gap-2">
                    {item.status === 'under_review' && <><Button size="sm" isPending={acting === `${item.account_id}:approve`} onPress={() => mutate(`${item.account_id}:approve`, { action: 'approve', account_id: item.account_id, reason: review_notes[item.account_id]?.trim() || 'Manual review passed' })}>Approve</Button><Button size="sm" variant="danger-soft" isDisabled={(review_notes[item.account_id] ?? '').trim().length < 3} isPending={acting === `${item.account_id}:reject`} onPress={() => mutate(`${item.account_id}:reject`, { action: 'reject', account_id: item.account_id, reason: review_notes[item.account_id]?.trim() ?? '' })}>Reject</Button></>}
                    {item.status === 'verified' && <Button size="sm" variant="danger-soft" isDisabled={(review_notes[item.account_id] ?? '').trim().length < 3} isPending={acting === `${item.account_id}:suspend`} onPress={() => mutate(`${item.account_id}:suspend`, { action: 'suspend', account_id: item.account_id, reason: review_notes[item.account_id]?.trim() ?? '' })}>Suspend</Button>}
                    {item.status === 'suspended' && <Button size="sm" isPending={acting === `${item.account_id}:reinstate`} onPress={() => mutate(`${item.account_id}:reinstate`, { action: 'reinstate', account_id: item.account_id, reason: review_notes[item.account_id]?.trim() || 'Operator review passed' })}>Reinstate</Button>}
                  </div>
                </div>
                {item.promotion_description && <p className="mt-3 text-[11.5px] leading-5 text-foreground/45">{item.promotion_description}</p>}
                <input aria-label={`Review note for ${item.account_id}`} className="mt-3 h-9 w-full rounded-lg border border-foreground/[0.1] bg-background px-3 text-[12px] text-foreground/70 outline-none transition focus:border-primary/50" maxLength={500} placeholder="Review note (required for reject or suspend)" value={review_notes[item.account_id] ?? ''} onChange={event => set_review_notes(current => ({ ...current, [item.account_id]: event.target.value }))} />
              </div>
            ))}
          </QueueCard>

          <QueueCard title="Risk quarantine" icon={<DangerTriangle size={14} weight="Bold" />} empty="No commission is quarantined.">
            {queue.commissions.map(item => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-foreground/[0.08] p-3">
                <div><p className="text-[12.5px] font-medium text-foreground/70">${(item.commission_cents / 100).toFixed(2)} commission</p><p className="mt-1 text-[11px] text-foreground/35">{item.risk_reason ?? 'Manual review'} · affiliate {item.referrer_id}</p></div>
                <Button size="sm" isPending={acting === item.id} onPress={() => mutate(item.id, { action: 'release_commission', commission_id: item.id, reason: 'Risk evidence reviewed and cleared' })}>Release</Button>
              </div>
            ))}
          </QueueCard>

          <QueueCard title="PayPal payouts" icon={<Wallet size={14} weight="Bold" />} empty="No payout is pending.">
            {queue.payouts.map(item => (
              <div key={item.id} className="grid gap-3 rounded-lg border border-foreground/[0.08] p-3 lg:grid-cols-[1fr_minmax(180px,260px)_auto] lg:items-center">
                <div><p className="text-[12.5px] font-medium text-foreground/70">${(item.amount_cents / 100).toFixed(2)} to {item.destination_email ?? item.destination_email_masked}</p><p className="mt-1 text-[11px] text-foreground/35">Account {item.account_id} · requested {new Date(item.created_at).toLocaleString()}</p></div>
                <input
                  aria-label={`PayPal reference for payout ${item.id}`}
                  className="h-9 rounded-lg border border-foreground/[0.1] bg-background px-3 text-[12px] text-foreground/70 outline-none transition focus:border-primary/50"
                  maxLength={240}
                  placeholder="PayPal transaction reference"
                  value={provider_refs[item.id] ?? ''}
                  onChange={event => set_provider_refs(current => ({ ...current, [item.id]: event.target.value }))}
                />
                <div className="flex gap-2"><Button size="sm" isDisabled={(provider_refs[item.id] ?? '').trim().length < 3} isPending={acting === `${item.id}:paid`} onPress={() => mutate(`${item.id}:paid`, { action: 'settle_payout', payout_id: item.id, status: 'paid', provider_ref: (provider_refs[item.id] ?? '').trim() })}>Mark paid</Button><Button size="sm" variant="danger-soft" isPending={acting === `${item.id}:failed`} onPress={() => mutate(`${item.id}:failed`, { action: 'settle_payout', payout_id: item.id, status: 'failed', provider_ref: '' })}>Fail</Button></div>
              </div>
            ))}
          </QueueCard>
        </>
      )}
    </div>
  )

}

/**
 * @description shared operator queue section.
 * @param {{ title: string; icon: React.ReactNode; empty: string; children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
function QueueCard({ title, icon, empty, children }: { title: string; icon: React.ReactNode; empty: string; children: React.ReactNode }) {

  const items = Array.isArray(children) ? children : [children]
  return (
    <Card>
      <Card.Header><div className="flex items-center gap-2 text-foreground/50">{icon}<p className="text-[13px] font-medium">{title}</p></div></Card.Header>
      <Separator />
      <Card.Content><div className="space-y-2">{items.length && items.some(Boolean) ? children : <p className="py-7 text-center text-[12px] text-foreground/30">{empty}</p>}</div></Card.Content>
    </Card>
  )

}
