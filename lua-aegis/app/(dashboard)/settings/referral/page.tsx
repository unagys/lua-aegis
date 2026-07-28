'use client'

// - referral settings tab — share link, reward stats, milestones, and the top-referrer leaderboard.  - \\
import { useState, useEffect, useCallback } from 'react'
import { cn }                               from '@/lib/utils'
import type { referral_overview,
              referral_leaderboard,
              referral_range }              from '@/models'

import { Button }        from '@hui-component/button'
import { Card }          from '@hui-component/card'
import { Input }         from '@hui-component/input'
import { Separator }     from '@hui-component/separator'
import { Skeleton }      from '@hui-component/skeleton'
import { Tabs }          from '@hui-component/tabs'
import { toast }         from '@hui-component/toast'

import { UsersGroupTwoRounded, Copy, CheckCircle,
         Gift, Cup, Wallet, TicketSale }    from '@solar-icons/react'

// - format integer cents as a USD label ('100' → '$1.00'). - \\
function __usd(cents: number): string {

  return `$${(Math.max(0, cents) / 100).toFixed(2)}`

}

/**
 * @description referral settings page — the caller's own referral link, rewards, and leaderboard.
 * @returns {JSX.Element}
 */
export default function ReferralPage() {

  const [overview,    set_overview]    = useState<referral_overview | null>(null)
  const [is_loading,  set_is_loading]  = useState(true)
  const [copied,      set_copied]      = useState(false)
  const [range,       set_range]       = useState<referral_range>('all_time')
  const [board,       set_board]       = useState<referral_leaderboard | null>(null)
  const [board_loading, set_board_loading] = useState(true)

  // - overview: link + stats + milestones. - \\
  useEffect(() => {
    fetch('/api/v3/referrals')
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.data) set_overview(d.data as referral_overview) })
      .catch(() => {})
      .finally(() => set_is_loading(false))
  }, [])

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

  // - next milestone the referrer hasn't reached yet, for the progress hint. - \\
  const next_milestone = overview?.milestones.find(m => !m.reached) ?? null

  return (
    <div className="space-y-5">

      {/* - PAGE HEADER - */}
      <div>
        <div className="flex items-center gap-2.5">
          <UsersGroupTwoRounded size={16} color="currentColor" weight="Bold" className="text-foreground/45" />
          <span className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
            Referral
          </span>
        </div>
        <p className="mt-1.5 pl-6.5 text-[12px] text-foreground/35 leading-relaxed">
          Invite friends and earn store credit toward your next plan. When someone you invite obfuscates
          their first script, you get paid.
        </p>
      </div>

      {/* - STATS GRID — separate cards - */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatTile loading={is_loading} icon={<UsersGroupTwoRounded size={14} color="currentColor" weight="Bold" />} label="Invited"   value={String(overview?.referred_total ?? 0)} />
        <StatTile loading={is_loading} icon={<CheckCircle size={14} color="currentColor" weight="Bold" />}          label="Qualified" value={String(overview?.qualified_count ?? 0)} />
        <StatTile loading={is_loading} icon={<Wallet size={14} color="currentColor" weight="Bold" />}               label="Credit"    value={__usd(overview?.credit_cents ?? 0)} highlight />
        <StatTile loading={is_loading} icon={<Gift size={14} color="currentColor" weight="Bold" />}                 label="Bonus obf" value={`+${overview?.obf_bonus ?? 0}`} />
      </div>

      {/* - SHARE LINK — below the stats grid - */}
      <Card>
        <div className="px-4 py-4">
          <div className="flex items-center gap-2 mb-3">
            <Gift size={14} color="currentColor" weight="Bold" className="text-foreground/45" />
            <p className="text-[13px] font-medium text-foreground/60">Your invite link</p>
          </div>
          {is_loading ? (
            <Skeleton className="h-[42px] w-full rounded-lg" />
          ) : (
            <div className="flex items-stretch gap-2">
              <Input
                aria-label ="Your invite link"
                readOnly
                value      ={overview?.link ?? '—'}
                variant    ="secondary"
                onFocus    ={e => (e.target as HTMLInputElement).select()}
                className  ="flex-1 min-w-0 text-[12.5px]"
              />
              <Button variant="secondary" size="sm" className="shrink-0" onPress={copy_link}>
                {copied ? <CheckCircle size={13} color="rgb(52,211,153)" weight="Bold" /> : <Copy size={13} color="currentColor" />}
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
          )}
        </div>
      </Card>

      {/* - MILESTONES - */}
      <Card>
        <Card.Header>
          <div className="flex items-center gap-2 w-full">
            <Cup size={14} color="currentColor" weight="Bold" className="text-foreground/45" />
            <p className="text-[13px] font-medium text-foreground/50">Milestones</p>
          </div>
        </Card.Header>
        <Separator />
        <Card.Content>
          {is_loading ? (
            <div className="space-y-2.5 py-1">
              {[0, 1, 2].map(i => <Skeleton key={i} className="h-8 w-full rounded-lg" />)}
            </div>
          ) : (
            <div className="space-y-2">
              {next_milestone && (
                <p className="text-[12px] text-foreground/40 mb-3">
                  {next_milestone.count - (overview?.qualified_count ?? 0)} more qualified{' '}
                  {next_milestone.count - (overview?.qualified_count ?? 0) === 1 ? 'referral' : 'referrals'} to unlock{' '}
                  <span className="text-foreground/70 font-medium">{__usd(next_milestone.credit_cents)} credit</span>.
                </p>
              )}
              {(overview?.milestones ?? []).map(m => (
                <div key={m.count} className="flex items-center justify-between py-1.5">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle
                      size={16}
                      color={m.reached ? 'rgb(52,211,153)' : 'currentColor'}
                      weight="Bold"
                      className={cn(!m.reached && 'text-foreground/15')}
                    />
                    <span className={cn('text-[13px]', m.reached ? 'text-foreground/70' : 'text-foreground/45')}>
                      {m.count} referrals
                    </span>
                  </div>
                  <span className={cn('text-[12.5px] font-medium', m.reached ? 'text-emerald-300/85' : 'text-foreground/40')}>
                    +{__usd(m.credit_cents)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card.Content>
      </Card>

      {/* - LEADERBOARD - */}
      <Card>
        <Card.Header>
          <div className="flex items-center justify-between gap-4 w-full">
            <div className="flex items-center gap-2">
              <Cup size={14} color="currentColor" weight="Bold" className="text-foreground/45" />
              <p className="text-[13px] font-medium text-foreground/50">Top inviters</p>
            </div>
            <Tabs selectedKey={range} onSelectionChange={k => set_range(k as referral_range)}>
              <Tabs.ListContainer>
                <Tabs.List
                  aria-label="Leaderboard range"
                  className="w-fit overflow-hidden *:h-6 *:w-fit *:px-3 *:text-[11.5px] *:font-medium *:data-[selected=true]:text-accent-foreground"
                >
                  <Tabs.Tab id="weekly">This week<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                  <Tabs.Tab id="all_time">All time<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>
            </Tabs>
          </div>
        </Card.Header>
        <Separator />
        <Card.Content>
          {board_loading ? (
            <div className="space-y-2 py-1">
              {[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-10 w-full rounded-lg" />)}
            </div>
          ) : !board || board.entries.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-[12.5px] text-foreground/35">No qualified referrals yet. Be the first on the board.</p>
            </div>
          ) : (
            <div className="space-y-1">
              {board.entries.map(e => (
                <div
                  key={e.rank}
                  className={cn(
                    'flex items-center gap-3 px-2.5 py-2 rounded-lg',
                    e.is_you && 'bg-foreground/[0.05]',
                  )}
                >
                  <span className={cn('w-5 text-center text-[12.5px] font-medium tabular-nums', e.rank <= 3 ? 'text-foreground/70' : 'text-foreground/30')}>
                    {e.rank}
                  </span>
                  {e.avatar_url ? (
                    <img src={e.avatar_url} alt="" className="w-7 h-7 rounded-full object-cover" />
                  ) : (
                    <div className="w-7 h-7 rounded-full bg-foreground/[0.06]" />
                  )}
                  <span className="flex-1 min-w-0 truncate text-[13px] text-foreground/70">
                    {e.username}{e.is_you && <span className="text-foreground/35"> (you)</span>}
                  </span>
                  <span className="text-[12.5px] font-medium text-foreground/55 tabular-nums">
                    {e.qualified_count}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card.Content>
      </Card>

      {/* - HOW IT WORKS - */}
      <Card>
        <Card.Header>
          <div className="flex items-center gap-2 w-full">
            <TicketSale size={14} color="currentColor" weight="Bold" className="text-foreground/45" />
            <p className="text-[13px] font-medium text-foreground/50">How it works</p>
          </div>
        </Card.Header>
        <Separator />
        <Card.Content>
          {is_loading ? (
            <Skeleton className="h-16 w-full rounded-lg" />
          ) : (
            <ul className="space-y-2.5 text-[12.5px] text-foreground/45 leading-relaxed">
              <li className="flex gap-2.5">
                <span className="text-foreground/25">1.</span>
                <span>Share your invite link. Anyone who signs up through it is tied to you.</span>
              </li>
              <li className="flex gap-2.5">
                <span className="text-foreground/25">2.</span>
                <span>
                  They instantly get <span className="text-foreground/70">+{overview?.new_user_bonus_obf ?? 0} obfuscations</span> and{' '}
                  <span className="text-foreground/70">{overview?.new_user_discount_pct ?? 0}% off</span> their first plan.
                </span>
              </li>
              <li className="flex gap-2.5">
                <span className="text-foreground/25">3.</span>
                <span>
                  Once they obfuscate their first script, you earn{' '}
                  <span className="text-foreground/70">{__usd(overview?.per_referral_credit_cents ?? 0)} credit</span> and{' '}
                  <span className="text-foreground/70">+{overview?.per_referral_obf ?? 0} obfuscations</span>.
                </span>
              </li>
              <li className="flex gap-2.5">
                <span className="text-foreground/25">4.</span>
                <span>Spend your credit at checkout — it covers up to half of any plan.</span>
              </li>
            </ul>
          )}
        </Card.Content>
      </Card>

    </div>
  )

}

interface StatTileProps {
  loading  : boolean
  icon     : React.ReactNode
  label    : string
  value    : string
  highlight?: boolean
}

/**
 * @description compact stat cell for the referral overview grid.
 * @param {StatTileProps} props
 * @returns {JSX.Element}
 */
function StatTile({ loading, icon, label, value, highlight }: StatTileProps) {

  return (
    <Card>
      <div className="px-3.5 py-3">
        <div className={cn('flex items-center gap-1.5 mb-1.5', highlight ? 'text-emerald-300/70' : 'text-foreground/30')}>
          {icon}
          <span className="text-[11px] font-medium tracking-wide">{label}</span>
        </div>
        {loading ? (
          <Skeleton className="h-6 w-12 rounded-md" />
        ) : (
          <p className={cn('text-[18px] font-semibold tabular-nums', highlight ? 'text-emerald-300/90' : 'text-foreground/85')} style={{ letterSpacing: '-0.4px' }}>
            {value}
          </p>
        )}
      </div>
    </Card>
  )

}
