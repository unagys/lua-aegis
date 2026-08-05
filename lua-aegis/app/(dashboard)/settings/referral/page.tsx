'use client'

// - referral settings tab — share link, reward stats, milestones, and the top-referrer leaderboard.  - \\
import { useState, useEffect, useCallback } from 'react'
import Image                                  from 'next/image'
import { cn, csrf_fetch }                   from '@/lib/utils'
import { __referral_affiliate_min_payout_cents,
         __referral_milestones,
         __referral_new_user_bonus_obf,
         __referral_new_user_discount_pct,
         __referral_per_referral_credit_cents,
         __referral_per_referral_obf }       from '@/lib/referral/config'
import type { referral_overview,
              referral_leaderboard,
              referral_range,
              referral_cash_ledger_entry }  from '@/models'

import { Button }        from '@hui-component/button'
import { Card }          from '@hui-component/card'
import { Input }         from '@hui-component/input'
import { Skeleton }      from '@hui-component/skeleton'
import { Table }         from '@hui-component/table'
import { Tabs }          from '@hui-component/tabs'
import { toast }         from '@hui-component/toast'

import { Copy, CheckCircle,
         Cup, TicketSale,
         ShieldCheck, ClockCircle }         from '@solar-icons/react'

// - format integer cents as a USD label ('100' → '$1.00'). - \\
function __usd(cents: number): string {

  const sign = cents < 0 ? '-' : ''
  return `${sign}$${(Math.abs(cents) / 100).toFixed(2)}`

}

function __ledger_delta(entry: referral_cash_ledger_entry): number {

  if (entry.kind === 'earn') return Math.abs(entry.amount_cents)
  if (entry.kind === 'payout' || entry.kind === 'clawback') return -Math.abs(entry.amount_cents)
  return entry.amount_cents

}

/**
 * @description referral settings page — the caller's own referral link, rewards, and leaderboard.
 * @returns {JSX.Element}
 */
export default function ReferralPage() {

  const [overview,    set_overview]    = useState<referral_overview | null>(null)
  const [overview_error, set_overview_error] = useState(false)
  const [is_loading,  set_is_loading]  = useState(true)
  const [copied,      set_copied]      = useState(false)
  const [range,       set_range]       = useState<referral_range>('all_time')
  const [board,       set_board]       = useState<referral_leaderboard | null>(null)
  const [board_loading, set_board_loading] = useState(true)
  const [channel, set_channel]        = useState('discord')
  const [source_url, set_source_url]  = useState('')
  const [promotion, set_promotion]    = useState('')
  const [submitting, set_submitting]  = useState(false)
  const [paypal_email, set_paypal_email] = useState('')
  const [payout_amount, set_payout_amount] = useState('')
  const [ledger, set_ledger]          = useState<referral_cash_ledger_entry[]>([])

  // - overview: link + stats + milestones. - \\
  const load_overview = useCallback(() => {
    set_overview_error(false)
    fetch('/api/v3/referrals')
      .then(r => {
        if (!r.ok) throw new Error('Could not load referral details')
        return r.json()
      })
      .then(d => {
        if (!d?.data) throw new Error('Referral details were missing')
        set_overview(d.data as referral_overview)
      })
      .catch(() => set_overview_error(true))
      .finally(() => set_is_loading(false))
  }, [])

  useEffect(() => { load_overview() }, [load_overview])

  const load_ledger = useCallback(() => {
    fetch('/api/v3/referrals/affiliate/ledger?limit=8')
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.data?.entries) set_ledger(d.data.entries as referral_cash_ledger_entry[]) })
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (!overview || overview.affiliate.status === 'standard') {
      set_ledger([])
      return
    }
    load_ledger()
  }, [overview, load_ledger])

  // - leaderboard: refetch on range change. - \\
  const load_board = useCallback((r: referral_range) => {
    set_board_loading(true)
    fetch(`/api/v3/referrals/leaderboard?range=${r}`)
      .then(res => res.ok ? res.json() : null)
      .then(d => { if (d?.data) set_board(d.data as referral_leaderboard) })
      .catch(() => {})
      .finally(() => set_board_loading(false))
  }, [])

  useEffect(() => { load_board(range) }, [range, load_board])

  const copy_link = () => {
    if (!overview?.link) return
    navigator.clipboard.writeText(overview.link).then(() => {
      set_copied(true)
      toast.success('Referral link copied')
      setTimeout(() => set_copied(false), 2000)
    }).catch(() => toast.danger('Could not copy — copy it manually'))
  }

  const submit_application = async () => {
    if (promotion.trim().length < 40) return toast.danger('Tell us how you plan to promote Lua Aegis')
    set_submitting(true)
    try {
      const response = await csrf_fetch('/api/v3/referrals/affiliate/apply', {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({
          primary_channel       : channel,
          source_url            : source_url.trim() || null,
          promotion_description : promotion.trim(),
          accepted_terms        : true,
        }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok) throw new Error(body?.error ?? 'Could not submit application')
      toast.success('Affiliate application submitted')
      load_overview()
    } catch (error) {
      toast.danger((error as Error).message)
    } finally {
      set_submitting(false)
    }
  }

  const request_payout = async () => {
    const amount_cents = Math.round(Number(payout_amount) * 100)
    if (!Number.isFinite(amount_cents)) return toast.danger('Enter a valid payout amount')
    if (!overview || amount_cents < overview.affiliate.minimum_payout_cents) return toast.danger(`Minimum payout is ${__usd(overview?.affiliate.minimum_payout_cents ?? __referral_affiliate_min_payout_cents)}`)
    if (amount_cents > overview.cash.matured_cents) return toast.danger('Payout amount exceeds matured cash')
    set_submitting(true)
    try {
      const response = await csrf_fetch('/api/v3/referrals/affiliate/payouts', {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ amount_cents, paypal_email }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok) throw new Error(body?.error ?? 'Could not request payout')
      toast.success('PayPal payout request submitted')
      set_payout_amount('')
      load_overview()
      load_ledger()
    } catch (error) {
      toast.danger((error as Error).message)
    } finally {
      set_submitting(false)
    }
  }

  // - next milestone the referrer hasn't reached yet, for the progress hint. - \\
  const visible_milestones = overview?.milestones ?? __referral_milestones.map(milestone => ({ ...milestone, reached: false }))
  const next_milestone     = visible_milestones.find(milestone => !milestone.reached) ?? null

  return (
    <div className="space-y-4">

      <div className="space-y-1">
        <h1 className="text-[15px] font-medium tracking-[-0.3px] text-foreground/85">Referral</h1>
        <p className="max-w-xl text-[12px] leading-5 text-foreground/40">
          Invite developers, track qualified customers, and manage the rewards you earn.
        </p>
      </div>

      {overview_error && (
        <StatusNote
          icon={<ShieldCheck size={15} weight="Bold" />}
          text="Referral details are temporarily unavailable. Your rewards are safe. Try again when the service is restored."
        />
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <SummaryMetric loading={is_loading} label="Invited" value={String(overview?.referred_total ?? 0)} />
        <SummaryMetric loading={is_loading} label="Qualified" value={String(overview?.qualified_count ?? 0)} />
        <SummaryMetric loading={is_loading} label="Store credit" value={__usd(overview?.credit_cents ?? 0)} highlight />
        <SummaryMetric loading={is_loading} label="Bonus obfuscations" value={`+${overview?.obf_bonus ?? 0}`} />
      </div>

      <Card className="overflow-hidden">
        <Card.Header>
          <div className="flex w-full flex-col gap-1 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
            <div>
              <h2 className="text-sm font-medium tracking-[-0.3px] text-foreground/80">Your invite link</h2>
              <Card.Description className="mt-0.5 text-xs leading-5 text-foreground/40">
                New customers get {overview?.new_user_discount_pct ?? __referral_new_user_discount_pct}% off and +{overview?.new_user_bonus_obf ?? __referral_new_user_bonus_obf} obfuscations.
              </Card.Description>
            </div>
            <p className="shrink-0 text-xs text-foreground/35">Rewards clear after a successful payment</p>
          </div>
        </Card.Header>
        <Card.Content>
          {is_loading ? (
            <Skeleton className="h-10 w-full rounded-lg" />
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                aria-label ="Your invite link"
                readOnly
                value      ={overview?.link ?? '—'}
                variant    ="secondary"
                onFocus    ={event => (event.target as HTMLInputElement).select()}
                className  ="min-h-10 min-w-0 flex-1 text-[12.5px]"
              />
              <Button
                variant   ="secondary"
                size      ="sm"
                className ="min-h-10 shrink-0 sm:min-w-24"
                isDisabled={!overview?.link}
                onPress   ={copy_link}
              >
                {copied ? <CheckCircle aria-hidden="true" size={14} color="currentColor" weight="Bold" /> : <Copy aria-hidden="true" size={14} color="currentColor" />}
                {copied ? 'Copied' : 'Copy link'}
              </Button>
            </div>
          )}
        </Card.Content>
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(17rem,2fr)]">
        <Card className="overflow-hidden">
          <Card.Header className="gap-1">
            <div className="flex w-full items-start justify-between gap-4">
              <div>
                <h2 className="text-sm font-medium tracking-[-0.3px] text-foreground/80">Verified affiliate</h2>
                <Card.Description className="mt-0.5 text-xs leading-5 text-foreground/40">
                  Qualify five cleared customers to apply for cash commission.
                </Card.Description>
              </div>
              {!is_loading && overview && (
                <span className="shrink-0 text-[12px] font-medium tabular-nums text-foreground/65">
                  {overview.affiliate.cleared_customers} / {overview.affiliate.required_customers}
                </span>
              )}
            </div>
          </Card.Header>
          <Card.Content>
            {is_loading ? (
              <div className="space-y-4">
                <Skeleton className="h-2 w-full rounded-full" />
                {[0, 1, 2].map(index => <Skeleton key={index} className="h-10 w-full rounded-lg" />)}
              </div>
            ) : !overview ? (
              <StatusNote icon={<ShieldCheck size={15} weight="Bold" />} text="Affiliate progress will appear when referral details are available." />
            ) : (
              <div className="space-y-5">
                <div>
                  <div
                    aria-label="Cleared customer progress"
                    aria-valuemax={overview.affiliate.required_customers}
                    aria-valuemin={0}
                    aria-valuenow={overview.affiliate.cleared_customers}
                    className="h-2 overflow-hidden rounded-full bg-foreground/[0.07]"
                    role="progressbar"
                  >
                    <div
                      className="h-full rounded-full bg-emerald-400"
                      style={{ width: `${overview.affiliate.progress_pct}%` }}
                    />
                  </div>
                  <p className="mt-2 text-[11.5px] leading-5 text-foreground/35">
                    A customer clears after a real payment stays refund-free for {overview.affiliate.maturation_days} days.
                  </p>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between gap-4">
                    <p className="text-[11px] font-medium text-foreground/40">Credit milestones</p>
                    {next_milestone && (
                      <p className="text-[11px] text-foreground/35">
                        {Math.max(0, next_milestone.count - overview.qualified_count)} to next reward
                      </p>
                    )}
                  </div>
                  <Table variant="secondary">
                    <Table.ScrollContainer>
                      <Table.Content aria-label="Credit milestones" className="w-full">
                        <Table.Header className="sr-only">
                          <Table.Column id="milestone" isRowHeader>Milestone</Table.Column>
                          <Table.Column id="status">Status</Table.Column>
                          <Table.Column id="reward">Reward</Table.Column>
                        </Table.Header>
                        <Table.Body>
                          {visible_milestones.map(milestone => {
                            const is_next = next_milestone?.count === milestone.count
                            return (
                              <Table.Row key={milestone.count} id={milestone.count}>
                                <Table.Cell className="h-11 px-0 text-[12.5px]">
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <CheckCircle
                                      aria-hidden="true"
                                      size={15}
                                      color="currentColor"
                                      weight="Bold"
                                      className={cn(milestone.reached ? 'text-emerald-300/80' : 'text-foreground/18')}
                                    />
                                    <span className={cn(milestone.reached ? 'text-foreground/70' : 'text-foreground/45')}>
                                      {milestone.count} qualified referrals
                                    </span>
                                  </div>
                                </Table.Cell>
                                <Table.Cell className="h-11 px-2 text-right text-[11px] text-foreground/35">
                                  {milestone.reached ? 'Earned' : is_next ? 'Next' : 'Locked'}
                                </Table.Cell>
                                <Table.Cell className={cn('h-11 px-0 text-right text-[12.5px] font-medium tabular-nums', milestone.reached ? 'text-emerald-300/80' : 'text-foreground/55')}>
                                  +{__usd(milestone.credit_cents)}
                                </Table.Cell>
                              </Table.Row>
                            )
                          })}
                        </Table.Body>
                      </Table.Content>
                    </Table.ScrollContainer>
                  </Table>
                </div>

                {overview.affiliate.status !== 'standard' && (
                  <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg bg-border/50 sm:grid-cols-5">
                    <CashCell label="Pending" value={__usd(overview.cash.pending_cents)} />
                    <CashCell label="Matured" value={__usd(overview.cash.matured_cents)} accent />
                    <CashCell label="In review" value={__usd(overview.cash.quarantined_cents)} />
                    <CashCell label="Reserved" value={__usd(overview.cash.reserved_cents)} />
                    <CashCell label="Paid" value={__usd(overview.cash.paid_cents)} />
                  </div>
                )}

                {overview.affiliate.can_apply && (
                  <div className="space-y-3 border-t border-border/50 pt-4">
                    <div>
                      <p className="text-[13px] font-medium text-foreground/75">Apply for cash commission</p>
                      <p className="mt-1 text-[11.5px] leading-4 text-foreground/40">
                        Approved referrals earn {overview.affiliate.commission_bps / 100}% on their first {overview.affiliate.payment_limit} payments.
                      </p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="space-y-1.5 text-[11.5px] text-foreground/45" htmlFor="affiliate-channel">
                        Primary channel
                        <select id="affiliate-channel" name="affiliate-channel" autoComplete="off" value={channel} onChange={event => set_channel(event.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-foreground/10 bg-background px-3 text-[12px] text-foreground/70 outline-none focus:border-emerald-400/40 focus-visible:ring-2 focus-visible:ring-emerald-400/15">
                          <option value="discord">Discord</option><option value="youtube">YouTube</option><option value="tiktok">TikTok</option><option value="website">Website</option><option value="other">Other</option>
                        </select>
                      </label>
                      <label className="space-y-1.5 text-[11.5px] text-foreground/45" htmlFor="affiliate-source">
                        Source URL <span className="text-foreground/25">(optional)</span>
                        <Input id="affiliate-source" name="affiliate-source" type="url" autoComplete="off" placeholder="https://example.com/channel" value={source_url} onChange={event => set_source_url(event.target.value)} variant="secondary" className="mt-1.5 min-h-10" />
                      </label>
                    </div>
                    <label className="block text-[11.5px] text-foreground/45" htmlFor="affiliate-promotion">
                      Promotion plan
                      <textarea id="affiliate-promotion" name="affiliate-promotion" autoComplete="off" value={promotion} onChange={event => set_promotion(event.target.value)} placeholder="Describe where and how you will promote Lua Aegis…" className="mt-1.5 min-h-24 w-full resize-y rounded-lg border border-foreground/10 bg-background px-3 py-2.5 text-[12px] text-foreground/70 outline-none placeholder:text-foreground/25 focus:border-emerald-400/40 focus-visible:ring-2 focus-visible:ring-emerald-400/15" />
                    </label>
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <p className="max-w-md text-[10.5px] leading-4 text-foreground/30">Submitting accepts the affiliate terms, refund reversals, 30-day maturation, and fraud review.</p>
                      <Button size="sm" className="min-h-10 shrink-0" isPending={submitting} onPress={submit_application}>Submit application</Button>
                    </div>
                  </div>
                )}

                {overview.affiliate.status === 'under_review' && <StatusNote icon={<ClockCircle size={15} weight="Bold" />} text="Your application is under manual review. Existing referrals stay in standard credit mode." />}
                {overview.affiliate.status === 'suspended' && <StatusNote icon={<ShieldCheck size={15} weight="Bold" />} text="New cash commission is paused. Pending commission remains in review until an operator completes the case." />}
                {overview.affiliate.status === 'rejected' && <StatusNote icon={<ShieldCheck size={15} weight="Bold" />} text={`You can apply again after ${overview.affiliate.reapply_at ? new Date(overview.affiliate.reapply_at).toLocaleDateString() : 'the cooldown'}.`} />}

                {overview.affiliate.status === 'verified' && (
                  <div className="space-y-3 border-t border-border/50 pt-4">
                    <div>
                      <p className="text-[13px] font-medium text-foreground/70">Request PayPal payout</p>
                      <p className="mt-1 text-[11.5px] text-foreground/35">Minimum {__usd(overview.affiliate.minimum_payout_cents)}. Only matured cash is available.</p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-[1fr_9rem_auto] sm:items-end">
                      <label className="text-[11.5px] text-foreground/45" htmlFor="payout-email">PayPal email<Input id="payout-email" name="payout-email" className="mt-1.5 min-h-10" type="email" autoComplete="email" spellCheck={false} placeholder="name@example.com" value={paypal_email} onChange={event => set_paypal_email(event.target.value)} variant="secondary" /></label>
                      <label className="text-[11.5px] text-foreground/45" htmlFor="payout-amount">Amount<Input id="payout-amount" name="payout-amount" className="mt-1.5 min-h-10" type="number" inputMode="decimal" min={overview.affiliate.minimum_payout_cents / 100} step="0.01" placeholder="USD" value={payout_amount} onChange={event => set_payout_amount(event.target.value)} variant="secondary" /></label>
                      <Button size="sm" className="min-h-10" isPending={submitting} onPress={request_payout}>Request payout</Button>
                    </div>
                  </div>
                )}

                {ledger.length > 0 && (
                  <div className="border-t border-border/50 pt-4">
                    <p className="mb-2 text-[11px] font-medium text-foreground/40">Recent cash activity</p>
                    <div className="divide-y divide-border/40">
                      {ledger.map(entry => {
                        const delta = __ledger_delta(entry)
                        return <div key={entry.id} className="flex min-h-9 items-center justify-between text-[12px]"><span className="capitalize text-foreground/45">{entry.kind}</span><span className={cn('tabular-nums', delta >= 0 ? 'text-emerald-300/80' : 'text-foreground/60')}>{delta >= 0 ? '+' : ''}{__usd(delta)}</span></div>
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </Card.Content>
        </Card>

        <div className="space-y-4">
          <Card className="overflow-hidden">
            <Card.Header>
              <div className="flex w-full items-center justify-between gap-3">
                <h2 className="text-sm font-medium tracking-[-0.3px] text-foreground/80">Top inviters</h2>
                <Tabs selectedKey={range} onSelectionChange={key => set_range(key as referral_range)}>
                  <Tabs.ListContainer>
                    <Tabs.List aria-label="Leaderboard range" className="w-fit overflow-hidden *:h-7 *:w-fit *:px-2.5 *:text-[11px] *:font-medium *:data-[selected=true]:text-accent-foreground">
                      <Tabs.Tab id="weekly">Week<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                      <Tabs.Tab id="all_time">All time<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                    </Tabs.List>
                  </Tabs.ListContainer>
                </Tabs>
              </div>
            </Card.Header>
            <Card.Content>
              {board_loading ? (
                <div className="space-y-2">
                  {[0, 1, 2].map(index => <Skeleton key={index} className="h-10 w-full rounded-lg" />)}
                </div>
              ) : !board || board.entries.length === 0 ? (
                <div className="flex flex-col items-center px-4 py-6 text-center">
                  <Cup aria-hidden="true" size={18} color="currentColor" weight="Bold" className="text-foreground/20" />
                  <p className="mt-2 text-[12.5px] font-medium text-foreground/55">No qualified referrals yet</p>
                  <p className="mt-1 max-w-56 text-[11.5px] leading-4 text-foreground/35">Share your link to start the leaderboard.</p>
                  <Button variant="tertiary" size="sm" className="mt-3 min-h-9" isDisabled={!overview?.link} onPress={copy_link}>Copy invite link</Button>
                </div>
              ) : (
                <div className="divide-y divide-border/40">
                  {board.entries.map(entry => (
                    <div key={entry.rank} className={cn('flex min-h-11 items-center gap-2.5 rounded-lg px-2 py-1.5', entry.is_you && 'bg-foreground/[0.045]')}>
                      <span className={cn('w-4 text-center text-[11.5px] font-medium tabular-nums', entry.rank <= 3 ? 'text-foreground/65' : 'text-foreground/30')}>{entry.rank}</span>
                      {entry.avatar_url ? (
                        <Image src={entry.avatar_url} alt="" width={26} height={26} unoptimized className="size-6.5 rounded-full object-cover" />
                      ) : (
                        <div className="size-6.5 rounded-full bg-foreground/[0.06]" />
                      )}
                      <span className="min-w-0 flex-1 truncate text-[12.5px] text-foreground/65">{entry.username}{entry.is_you && <span className="text-foreground/35"> (you)</span>}</span>
                      <span className="text-[12px] font-medium tabular-nums text-foreground/50">{entry.qualified_count}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card.Content>
          </Card>

          <Card className="overflow-hidden">
            <Card.Header>
              <div className="flex items-center gap-2">
                <TicketSale aria-hidden="true" size={14} color="currentColor" weight="Bold" className="text-foreground/35" />
                <h2 className="text-sm font-medium tracking-[-0.3px] text-foreground/80">How it works</h2>
              </div>
            </Card.Header>
            <Card.Content>
              {is_loading ? (
                <div className="space-y-3">{[0, 1, 2].map(index => <Skeleton key={index} className="h-10 w-full rounded-lg" />)}</div>
              ) : (
                <div>
                  <ol className="space-y-4">
                    <ProcessStep number="1" title="Share your link">Signups through your link are attributed to you.</ProcessStep>
                    <ProcessStep number="2" title="They get a head start">New customers receive +{overview?.new_user_bonus_obf ?? __referral_new_user_bonus_obf} obfuscations and {overview?.new_user_discount_pct ?? __referral_new_user_discount_pct}% off their first plan.</ProcessStep>
                    <ProcessStep number="3" title="You earn after payment">
                      {overview?.affiliate.status === 'verified'
                        ? `${(overview.affiliate.commission_bps / 100).toFixed(0)}% cash on their first ${overview.affiliate.payment_limit} successful payments. Bonus obfuscations and milestones still apply.`
                        : `${__usd(overview?.per_referral_credit_cents ?? __referral_per_referral_credit_cents)} credit and +${overview?.per_referral_obf ?? __referral_per_referral_obf} obfuscations after their first payment clears.`}
                    </ProcessStep>
                  </ol>
                  <div className="mt-4 border-t border-border/50 pt-3 text-[10.5px] leading-4 text-foreground/30">
                    Credit covers up to half of a plan. Self-referrals, shared payer identities, refunds, and chargebacks can block or reverse rewards. Account referrals are separate from project Invite Rewards.
                  </div>
                </div>
              )}
            </Card.Content>
          </Card>
        </div>
      </div>
    </div>
  )

}

interface SummaryMetricProps {
  loading   : boolean
  label     : string
  value     : string
  highlight?: boolean
}

/**
 * @description overview-style metric card for the referral summary.
 * @param {SummaryMetricProps} props
 * @returns {JSX.Element}
 */
function SummaryMetric({ loading, label, value, highlight }: SummaryMetricProps) {

  return (
    <Card className={cn('relative overflow-hidden', highlight && 'border-emerald-400/20')}>
      <Card.Content className="p-0">
        <div className="flex min-h-24 flex-col justify-center gap-1.5 px-3 py-3">
          <p className="text-sm text-foreground/40">{label}</p>
          {loading ? (
            <Skeleton className="h-8 w-16 rounded-md" />
          ) : (
            <p className={cn('text-[2rem] font-medium leading-none tracking-tight tabular-nums', highlight ? 'text-emerald-300/90' : 'text-foreground')}>
              {value}
            </p>
          )}
        </div>
      </Card.Content>
    </Card>
  )

}

/**
 * @description compact cash balance cell for the affiliate wallet.
 * @param {{ label: string; value: string; accent?: boolean }} props
 * @returns {JSX.Element}
 */
function CashCell({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {

  return (
    <div className="bg-background px-3 py-2.5">
      <p className={cn('text-[13px] font-medium tabular-nums', accent ? 'text-emerald-300/85' : 'text-foreground/65')}>{value}</p>
      <p className="mt-1 text-[10.5px] text-foreground/30">{label}</p>
    </div>
  )

}

/**
 * @description affiliate status message with a consistent icon treatment.
 * @param {{ icon: React.ReactNode; text: string }} props
 * @returns {JSX.Element}
 */
function StatusNote({ icon, text }: { icon: React.ReactNode; text: string }) {

  return (
    <div className="flex gap-2.5 rounded-lg border border-foreground/[0.08] bg-foreground/[0.025] p-3 text-[11.5px] leading-5 text-foreground/45" role="status">
      <span className="mt-0.5 shrink-0 text-foreground/35">{icon}</span>{text}
    </div>
  )

}

/**
 * @description numbered step in the compact referral explanation.
 * @param {{ number: string; title: string; children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
function ProcessStep({ number, title, children }: { number: string; title: string; children: React.ReactNode }) {

  return (
    <li className="flex gap-3">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-foreground/[0.06] text-[10.5px] font-medium tabular-nums text-foreground/45">{number}</span>
      <div className="min-w-0">
        <p className="text-[12px] font-medium text-foreground/65">{title}</p>
        <p className="mt-0.5 text-[11.5px] leading-4.5 text-foreground/38">{children}</p>
      </div>
    </li>
  )

}
