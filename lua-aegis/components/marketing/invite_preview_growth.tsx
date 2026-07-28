'use client'

// - inert visual repro of the Invite Rewards economy header (the stats + budget block inside            - \\
// -  app/(dashboard)/rewards/elements/invite_rewards_overview.tsx) for the marketing Invite composite.   - \\
// -  kept deliberately sparse: growth numbers only land if they are not buried, and the budget bar is    - \\
// -  the whole answer to "what stops this from draining me". dark-locked, no network, and fully STILL — - \\
// -  the composite is a preview of the UI, not a demo that plays.                                        - \\
import { ShieldCheck }       from '@solar-icons/react'
import { Card }              from '@hui-component/card'
import { public_asset_path } from '@/lib/public_asset_url'

const __stats = [
  { label: 'Qualified invites', value: '318' },
  { label: 'Active inviters',   value: '46'  },
]

// - one named leader, not a full board: the point is that somebody is visibly winning, which is what - \\
// -  makes the rest of a community start sharing. the ledger panel already carries the long list.      - \\
const __leader = { user: 'ravenbyte', avatar: 1, invites: '34' }

// - budget is shown spent-of-cap rather than as a bare number so the bar reads as a ceiling. - \\
const __budget = { spent: 2226, cap: 5000, unit: 'days' }

/**
 * @description inert reproduction of the invite economy summary for the marketing composite — headline
 *   growth counters plus the budget cap that bounds total payout.
 * @returns {JSX.Element}
 */
export function InvitePreviewGrowth() {

  const pct = Math.round((__budget.spent / __budget.cap) * 100)

  return (
    <div className="dark w-[400px] text-foreground">

      <Card>
        <Card.Content className="p-0">

          <div className="px-4 pb-3 pt-4">
            <p className="text-[15px] font-normal text-foreground/95" style={{ letterSpacing: '-0.2px' }}>Invite economy</p>
            <p className="mt-0.5 text-[12px] text-foreground/40">This month, across every project.</p>
          </div>

          <div className="grid grid-cols-2 gap-px border-t border-separator bg-separator">
            {__stats.map(s => (
              <div key={s.label} className="bg-surface px-4 py-3">
                <p className="text-[22px] font-semibold leading-none text-foreground/90 tabular-nums">{s.value}</p>
                <p className="mt-1.5 text-[11px] text-foreground/40">{s.label}</p>
              </div>
            ))}
          </div>

          <div className="border-t border-separator px-4 py-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="inline-flex size-[22px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-foreground/[0.08]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={public_asset_path(`/assets/avatar/template/${__leader.avatar}.png`)} alt={__leader.user} className="h-full w-full object-cover" />
                </span>
                <div>
                  <p className="text-[12.5px] leading-none text-foreground/85">{__leader.user}</p>
                  <p className="mt-1 text-[11px] leading-none text-foreground/40">Leading inviter</p>
                </div>
              </div>
              <p className="text-[12px] tabular-nums text-foreground/55">{__leader.invites} invites</p>
            </div>
          </div>

          <div className="border-t border-separator px-4 py-3.5">
            <div className="flex items-baseline justify-between">
              <p className="text-[11px] text-foreground/40">Budget spent</p>
              <p className="text-[11.5px] text-foreground/60">
                {__budget.spent.toLocaleString('en-US')} <span className="text-foreground/30">of {__budget.cap.toLocaleString('en-US')} {__budget.unit}</span>
              </p>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.08]">
              <div className="h-full rounded-full bg-emerald-400/70" style={{ width: `${pct}%` }} />
            </div>
          </div>

          <div className="flex items-start gap-2 border-t border-separator px-4 py-3">
            <ShieldCheck size={15} weight="Linear" className="mt-px shrink-0 text-emerald-400/70" />
            <p className="text-[11.5px] leading-[1.45] text-foreground/45">
              Payouts stop the moment the cap is reached. Self-invites and VPN signups never qualify.
            </p>
          </div>

        </Card.Content>
      </Card>

    </div>
  )

}
