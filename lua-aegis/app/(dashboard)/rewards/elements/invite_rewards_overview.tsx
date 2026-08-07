'use client'

// - owner audit view for Invite Rewards economy: a per-project Users list (invite link / earned / manage) - \\
// - plus budget-scoped leaderboard, recent wallet ledger, and cash payouts. each block is its own section - \\
// - card (matching the Projects table). read-only — everything mutating happens through the atomic RPCs.  - \\

import { useEffect, useState, useRef } from 'react'
import { Ranking,
         UsersGroupRounded,
         Copy,
         Link as LinkIcon,
         Wallet,
         UserRounded }        from '@solar-icons/react'
import { Card }              from '@hui-component/card'
import { Table }             from '@hui-component/table'
import { Button }            from '@hui-component/button'
import { Modal as HuiModal,
         useOverlayState }   from '@hui-component/modal'
import { toast }             from '@hui-component/toast'
import { Badge }             from '@hui-component/badge'
import { Xmark }             from '@gravity-ui/icons'
import { cn, csrf_fetch }    from '@/lib/utils'
import { public_asset_path } from '@/lib/public_asset_url'
import { invite_currency_format_minor,
         invite_default_cash_currency } from '@/lib/invite/currency'

interface lb_entry  { rank: number; discord_id: string; username: string; avatar_url: string | null; qualified_count: number; lifetime_earned: number; balance: number; invite_code: string | null; invite_url: string | null; joined_at: string | null }
interface ledger_row { id: string; owner_discord_id: string; kind: string; amount: number; currency: string; currency_code?: string | null; ref: string | null; created_at: string }
interface payout_row { id: string; owner_discord_id: string; amount: number; currency_code?: string | null; status: string; created_at: string }

export interface invite_overview {
  currency   : string
  reward_type: string
  budget     : { cap: number; spent: number; exhausted: boolean }
  stats      : { total_invites: number; qualified_invites: number; pending_invites: number; active_inviters: number; points_distributed: number; conversion_pct: number }
  leaderboard: lb_entry[]
  ledger     : ledger_row[]
  payouts    : payout_row[]
}

function economy_amount(value: number, is_cash: boolean, currency_code: string): string {

  return is_cash ? invite_currency_format_minor(value, currency_code) : `${value} pts`

}

function signed_economy_amount(value: number, negative: boolean, is_cash: boolean, currency_code: string): string {

  return `${negative ? '-' : '+'}${economy_amount(value, is_cash, currency_code)}`

}

// - copy any value to the clipboard with a toast. no-op when the value is empty. - \\
function copy_value(value: string | null, label: string) {

  if (!value) return
  void navigator.clipboard.writeText(value).then(
    () => toast.success(`${label} copied`),
    () => toast.danger('Copy failed'),
  )
}

// - demo avatar fallback: pick one of the bundled gradient templates deterministically by id so - \\
// - each inviter keeps a stable face across renders even without a real Discord avatar url.      - \\
const __demo_avatar_count = 5
function demo_avatar(seed: string): string {

  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  const n = (h % __demo_avatar_count) + 1
  return public_asset_path(`/assets/avatar/template/${n}.png`)
}

// - small round avatar. resolves to the real Discord avatar when present, otherwise a stable  - \\
// - demo avatar keyed by `seed` (never a bare letter) so the list always shows a real face.    - \\
function Avatar({ url, name, seed, size = 26 }: { url: string | null; name: string; seed: string; size?: number }) {

  const src = url ?? demo_avatar(seed)
  return (
    <span
      className="inline-flex items-center justify-center overflow-hidden rounded-full bg-foreground/[0.08] shrink-0"
      style={{ width: size, height: size }}
    >
      <img src={src} alt={name} className="h-full w-full object-cover" />
    </span>
  )
}

// - a titled section card matching the Projects table shell (header + p-0 table body). - \\
function SectionCard({ title, description, empty, children }: { title: string; description: string; empty?: string; children?: React.ReactNode }) {

  return (
    <Card>
      <Card.Header>
        <div className="flex flex-col gap-0.5">
          <Card.Title style={{ letterSpacing: '-0.3px' }}>{title}</Card.Title>
          <Card.Description>{description}</Card.Description>
        </div>
      </Card.Header>
      <Card.Content className="p-0">
        {empty ? <div className="px-4 py-6 text-xs text-foreground/40">{empty}</div> : children}
      </Card.Content>
    </Card>
  )
}

// - wraps tab content with an animated height transition driven by ResizeObserver; only shrinks on - \\
// - tab switches so inner collapsibles never make the modal reposition. mirrors the users modal.    - \\
function AnimatedTabContent({ children, tab_key }: { children: React.ReactNode; tab_key: string }) {

  const inner_ref            = useRef<HTMLDivElement>(null)
  const [height, set_height] = useState<number | null>(null)

  useEffect(() => {

    const el = inner_ref.current
    if (!el) return
    const ro = new ResizeObserver(entries => {
      const h = entries[0]?.contentRect.height
      if (h == null) return
      set_height(h)
    })
    ro.observe(el)
    return () => ro.disconnect()

  }, [])

  // - keep the scroll position stable when a focus lands inside the panel. - \\
  const __handle_focus_capture = () => {

    const el = inner_ref.current
    if (!el) return
    const top = el.scrollTop
    requestAnimationFrame(() => { el.scrollTop = top })

  }

  return (
    <div
      className="overflow-hidden min-h-0"
      style={{
        height    : height !== null ? `${height}px` : 'auto',
        transition: 'height 280ms cubic-bezier(0.4, 0, 0.2, 1)',
      }}
    >
      <div
        ref            ={inner_ref}
        className      ="overflow-y-auto"
        onFocusCapture ={__handle_focus_capture}
        style          ={{ maxHeight: 'min(400px, calc(100dvh - 280px))' }}
        data-tab-key   ={tab_key}
      >
        {children}
      </div>
    </div>
  )

}

/**
 * @description Invite Rewards owner audit overview for a single project. read-only Users list + budget /
 *   leaderboard / ledger / payout sections. when `data` is supplied by the parent it renders that directly
 *   (no fetch); otherwise it fetches its own overview and re-fetches when the selected project changes.
 * @param {{ projectUuid: string; data?: invite_overview | null; onSettled?: () => void }} props
 * @returns {JSX.Element | null}
 */
export default function InviteRewardsOverview({ projectUuid, data: preloaded, onSettled }: { projectUuid: string; data?: invite_overview | null; onSettled?: () => void }) {

  const [fetched, set_data]  = useState<invite_overview | null>(null)
  const [loading, set_load]  = useState(preloaded === undefined)
  const [active, set_active] = useState<lb_entry | null>(null)
  const [tab, set_tab]       = useState<'overview' | 'logs' | 'manage'>('overview')
  const [settling, set_settling] = useState<string | null>(null)
  const manage               = useOverlayState()

  useEffect(() => {

    if (preloaded !== undefined) return
    if (!projectUuid) return
    let alive = true
    set_load(true)
    void (async () => {
      try {
        const res  = await fetch(`/api/v3/projects/${projectUuid}/invites/overview`)
        const json = await res.json()
        if (alive && json?.success) set_data(json.data as invite_overview)
      } catch {
        // - non-fatal — the audit sections just stay hidden. - \\
      } finally {
        if (alive) set_load(false)
      }
    })()
    return () => { alive = false }

  }, [projectUuid, preloaded])

  const data = preloaded !== undefined ? preloaded : fetched
  if ((preloaded === undefined && loading) || !data) return null

  const is_econ       = data.reward_type === 'points' || data.reward_type === 'cash'
  const is_cash       = data.reward_type === 'cash'
  const currency_code = /^[A-Z]{3}$/.test(data.currency) ? data.currency : invite_default_cash_currency
  const users         = data.leaderboard

  // - open the read-only manage drawer for one inviter. - \\
  const open_manage = (u: lb_entry) => { set_active(u); set_tab('overview'); manage.open() }

  // - settle a pending cash payout. 'failed' refunds the wallet inside the RPC, so the owner can safely - \\
  // - mark a transfer that never landed. the parent owns the data when it preloads, so refresh via the   - \\
  // - callback then; otherwise re-fetch locally.                                                          - \\
  const settle_payout = async (payout_id: string, status: 'paid' | 'failed') => {

    set_settling(payout_id)
    try {
      const res  = await csrf_fetch(`/api/v3/projects/${projectUuid}/invites/payouts`, {
        method : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ payout_id, status }),
      })
      const json = await res.json()
      if (!json?.success) { toast.danger(json?.error ?? 'Could not settle this payout'); return }
      toast.success(status === 'paid' ? 'Payout marked as paid' : 'Payout marked as failed — balance refunded')
      if (onSettled) { onSettled(); return }
      const next = await fetch(`/api/v3/projects/${projectUuid}/invites/overview`).then(r => r.json()).catch(() => null)
      if (next?.success) set_data(next.data as invite_overview)
    } catch {
      toast.danger('Could not settle this payout')
    } finally {
      set_settling(null)
    }

  }

  return (
    <div className="space-y-5">

      {/* - users list — the primary people view: profile, invites, earned, invite link, manage. - */}
      <SectionCard
        title      ="Users"
        description="Members inviting for this project"
        empty      ={users.length === 0 ? 'No inviters yet — share the invite page to get started.' : undefined}
      >
        <Table>
          <Table.ScrollContainer>
            <Table.Content aria-label="Users">
              <Table.Header>
                <Table.Column id="user"    isRowHeader className="whitespace-nowrap">User</Table.Column>
                <Table.Column id="invites"             className="whitespace-nowrap">Invites</Table.Column>
                {is_econ && <Table.Column id="earned"  className="whitespace-nowrap">Earned</Table.Column>}
                {is_econ && <Table.Column id="balance" className="whitespace-nowrap">Balance</Table.Column>}
                <Table.Column id="link"                className="whitespace-nowrap">Invite link</Table.Column>
                <Table.Column id="act"                 className="w-24 whitespace-nowrap text-right">Actions</Table.Column>
              </Table.Header>
              <Table.Body>
                {users.map(u => (
                  <Table.Row key={u.discord_id} id={u.discord_id}>
                    <Table.Cell>
                      <div className="flex items-center gap-2.5">
                        <Avatar url={u.avatar_url} name={u.username} seed={u.discord_id} />
                        <div className="flex flex-col min-w-0">
                          <span className="text-[12.5px] font-medium text-foreground/80 truncate">{u.username}</span>
                          <span className="text-[10.5px] text-foreground/35 truncate">@{u.username}</span>
                        </div>
                      </div>
                    </Table.Cell>
                    <Table.Cell>
                      <span className="text-[12px] tabular-nums text-foreground/60 whitespace-nowrap">{u.qualified_count} inv</span>
                    </Table.Cell>
                    {is_econ && (
                      <Table.Cell>
                        <span className="text-[12px] tabular-nums text-foreground/80">{economy_amount(u.lifetime_earned, is_cash, currency_code)}</span>
                      </Table.Cell>
                    )}
                    {is_econ && (
                      <Table.Cell>
                        <span className="text-[12px] tabular-nums text-foreground/60">{economy_amount(u.balance, is_cash, currency_code)}</span>
                      </Table.Cell>
                    )}
                    <Table.Cell>
                      {u.invite_url ? (
                        <button
                          type     ="button"
                          onClick  ={() => copy_value(u.invite_url, 'Invite link')}
                          className="group inline-flex items-center gap-1.5 text-[11.5px] text-foreground/55 hover:text-foreground/85 transition-colors"
                        >
                          <LinkIcon size={12} color="currentColor" className="text-foreground/35" />
                          <span className="tabular-nums">{u.invite_code}</span>
                          <Copy size={11} color="currentColor" className="text-foreground/35 group-hover:text-foreground/60" />
                        </button>
                      ) : <span className="text-[12px] text-foreground/25">—</span>}
                    </Table.Cell>
                    <Table.Cell>
                      <div className="flex justify-end">
                        <Button size="sm" variant="secondary" onPress={() => open_manage(u)}>Manage</Button>
                      </div>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Content>
          </Table.ScrollContainer>
        </Table>
      </SectionCard>

      {/* - leaderboard — ranked highlight of the top inviters. - */}
      <SectionCard
        title      ="Top inviters"
        description="Ranked by qualified invites"
        empty      ={users.length === 0 ? 'No qualified invites yet.' : undefined}
      >
        <Table>
          <Table.ScrollContainer>
            <Table.Content aria-label="Top inviters">
              <Table.Header>
                <Table.Column id="rank"    isRowHeader className="w-12 whitespace-nowrap">#</Table.Column>
                <Table.Column id="inviter"             className="whitespace-nowrap">Inviter</Table.Column>
                <Table.Column id="invites"             className="whitespace-nowrap">Invites</Table.Column>
                {is_econ && <Table.Column id="earned"  className="whitespace-nowrap">Earned</Table.Column>}
              </Table.Header>
              <Table.Body>
                {users.slice(0, 5).map(e => (
                  <Table.Row key={e.discord_id} id={e.discord_id}>
                    <Table.Cell>
                      <span className="text-[12px] font-medium tabular-nums text-foreground/40">{e.rank}</span>
                    </Table.Cell>
                    <Table.Cell>
                      <div className="flex items-center gap-2.5">
                        <Avatar url={e.avatar_url} name={e.username} seed={e.discord_id} size={22} />
                        <span className="text-[12.5px] text-foreground/70">{e.username}</span>
                      </div>
                    </Table.Cell>
                    <Table.Cell>
                      <span className="text-[12px] tabular-nums text-foreground/50 whitespace-nowrap">{e.qualified_count} inv</span>
                    </Table.Cell>
                    {is_econ && (
                      <Table.Cell>
                        <span className="text-[12px] tabular-nums text-foreground/80">{economy_amount(e.lifetime_earned, is_cash, currency_code)}</span>
                      </Table.Cell>
                    )}
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Content>
          </Table.ScrollContainer>
        </Table>
      </SectionCard>

      {/* - recent wallet ledger (economy only). - */}
      {is_econ && data.ledger.length > 0 && (
        <SectionCard title="Recent activity" description="Latest wallet earns and redemptions">
          <Table>
            <Table.ScrollContainer>
              <Table.Content aria-label="Recent activity">
                <Table.Header>
                  <Table.Column id="kind"    isRowHeader className="whitespace-nowrap">Type</Table.Column>
                  <Table.Column id="inviter"             className="whitespace-nowrap">Inviter</Table.Column>
                  <Table.Column id="amount"              className="whitespace-nowrap">Amount</Table.Column>
                </Table.Header>
                <Table.Body>
                  {data.ledger.slice(0, 10).map(r => (
                    <Table.Row key={r.id} id={r.id}>
                      <Table.Cell>
                        <span className="text-[12px] capitalize text-foreground/45 whitespace-nowrap">{r.kind}</span>
                      </Table.Cell>
                      <Table.Cell>
                        <span className="text-[12px] text-foreground/60">{r.owner_discord_id}</span>
                      </Table.Cell>
                      <Table.Cell>
                        <span className={`text-[12px] tabular-nums whitespace-nowrap ${r.kind === 'earn' || r.kind === 'clawback' || r.kind === 'adjust' ? 'text-emerald-500' : 'text-foreground/70'}`}>
                          {signed_economy_amount(
                            r.amount,
                            r.kind === 'redeem' || r.kind === 'payout',
                            is_cash,
                            r.currency_code ?? currency_code,
                          )}
                        </span>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Content>
            </Table.ScrollContainer>
          </Table>
        </SectionCard>
      )}

      {/* - cash payout requests (cash only). - */}
      {data.reward_type === 'cash' && data.payouts.length > 0 && (
        <SectionCard title="Payout requests" description="Cash payouts awaiting settlement">
          <Table>
            <Table.ScrollContainer>
              <Table.Content aria-label="Payout requests">
                <Table.Header>
                  <Table.Column id="inviter" isRowHeader className="whitespace-nowrap">Inviter</Table.Column>
                  <Table.Column id="amount"              className="whitespace-nowrap">Amount</Table.Column>
                  <Table.Column id="status"              className="whitespace-nowrap">Status</Table.Column>
                  <Table.Column id="actions"             className="whitespace-nowrap">Settle</Table.Column>
                </Table.Header>
                <Table.Body>
                  {data.payouts.slice(0, 10).map(p => (
                    <Table.Row key={p.id} id={p.id}>
                      <Table.Cell>
                        <span className="text-[12px] text-foreground/60">{p.owner_discord_id}</span>
                      </Table.Cell>
                      <Table.Cell>
                        <span className="text-[12px] tabular-nums text-foreground/80 whitespace-nowrap">
                          {economy_amount(p.amount, true, p.currency_code ?? currency_code)}
                        </span>
                      </Table.Cell>
                      <Table.Cell>
                        <span className="text-[12px] capitalize text-foreground/45 whitespace-nowrap">{p.status}</span>
                      </Table.Cell>
                      <Table.Cell>
                        {p.status === 'pending' ? (
                          <div className="flex items-center gap-1.5">
                            <Button
                              size     ="sm"
                              variant  ="secondary"
                              isDisabled={settling !== null}
                              onPress  ={() => { void settle_payout(p.id, 'paid') }}
                            >
                              {settling === p.id ? 'Saving…' : 'Paid'}
                            </Button>
                            <Button
                              size     ="sm"
                              variant  ="tertiary"
                              isDisabled={settling !== null}
                              onPress  ={() => { void settle_payout(p.id, 'failed') }}
                            >
                              Failed
                            </Button>
                          </div>
                        ) : (
                          <span className="text-[12px] text-foreground/25">—</span>
                        )}
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Content>
            </Table.ScrollContainer>
          </Table>
        </SectionCard>
      )}

      {/* - manage modal — mirrors the Manage Users detail shell: banner + floated avatar + tabbed body. - */}
      <HuiModal state={manage}>
        <HuiModal.Backdrop isDismissable>
          <HuiModal.Container placement="center">
            <HuiModal.Dialog className="!p-0 overflow-hidden liquid-glass-border sm:!max-w-[520px] max-h-[calc(100dvh-2rem)] sm:max-h-[640px] flex flex-col">
              {active && (() => {

                const logs        = data.ledger.filter(r => r.owner_discord_id === active.discord_id)
                const joined_text = active.joined_at ? new Date(active.joined_at).toLocaleDateString() : null

                return (
                <div className="flex flex-col relative flex-1 min-h-0">

                  {/* - close button — frosted glass, top-right. - */}
                  <Button
                    isIconOnly
                    variant   ="ghost"
                    size      ="sm"
                    aria-label="Close"
                    onPress   ={manage.close}
                    className ="absolute top-3 right-3 z-20 bg-default/40 backdrop-blur-md hover:bg-default/65 liquid-glass-border"
                  >
                    <Xmark />
                  </Button>

                  {/* - banner: plain accent-soft strip (no Discord banner data here). - */}
                  <div className="p-2 pb-0">
                    <div className="relative h-27 w-full shrink-0 rounded-2xl overflow-hidden bg-accent-soft" />
                  </div>

                  {/* - identity: avatar floated up over the banner (real avatar, else demo avatar). - */}
                  <div className="relative z-10 px-5 -mt-10">
                    <span className="inline-flex size-19 items-center justify-center overflow-hidden rounded-full ring-4 ring-overlay bg-overlay shadow-lg shrink-0">
                      <img src={active.avatar_url ?? demo_avatar(active.discord_id)} alt={active.username} className="h-full w-full object-cover" />
                    </span>
                  </div>

                  {/* - name + rank chip + @handle · copy-id. - */}
                  <div className="px-5 mt-3">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-[17px] font-normal text-foreground/100 truncate leading-tight" style={{ letterSpacing: '-0.2px' }}>{active.username}</p>
                      <Badge size="sm" variant="soft" color="accent" className="tabular-nums">#{active.rank}</Badge>
                    </div>
                    <div className="flex items-center gap-2.5 mt-0.5 flex-wrap">
                      <span className="text-[14px] text-foreground/60">@{active.username}</span>
                      <span className="text-foreground/15 text-[10px] select-none">·</span>
                      <button
                        type     ="button"
                        onClick  ={() => copy_value(active.discord_id, 'Discord ID')}
                        className="text-[14px] text-foreground/35 font-mono hover:text-foreground/55 transition-colors flex items-center gap-1"
                      >
                        <Copy size={11} color="currentColor" />
                        {active.discord_id}
                      </button>
                    </div>
                  </div>

                  {/* - tab bar: outer positions the separator; inner scrolls horizontally only. - */}
                  <div className="relative mt-4">
                    <div className="absolute bottom-0 inset-x-0 h-px bg-separator pointer-events-none" />
                    <div className="flex overflow-x-auto overflow-y-hidden scrollbar-hide px-4 gap-0.5">
                      {([
                        { id: 'overview' as const, label: 'Overview' },
                        { id: 'logs'     as const, label: 'Logs'     },
                        { id: 'manage'   as const, label: 'Manage'   },
                      ]).map(({ id, label }) => (
                        <button
                          key      ={id}
                          onClick  ={() => set_tab(id)}
                          className={cn(
                            'relative text-[13px] px-4 py-2.5 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0',
                            'after:absolute after:bottom-0 after:inset-x-0 after:h-[1.5px] after:transition-colors',
                            tab === id
                              ? 'text-foreground/80 after:bg-foreground/60'
                              : 'text-foreground/35 after:bg-transparent hover:text-foreground/55',
                          )}
                        >
                          {label}
                          {id === 'logs' && logs.length > 0 && (
                            <span className="text-[10px] rounded-full px-1.5 py-px bg-success-soft-hover text-success">{logs.length}</span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* - tab content. - */}
                  <AnimatedTabContent tab_key={tab}>

                    {tab === 'overview' && (
                      <div className="divide-y divide-separator pb-2">

                        <div className="flex items-center gap-4 px-5 py-2.5">
                          <div className="flex items-center gap-2.5 w-36 shrink-0">
                            <UsersGroupRounded size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                            <span className="text-[13px] text-foreground/40">Qualified Invites</span>
                          </div>
                          <span className="text-[13px] text-foreground/75 tabular-nums">{active.qualified_count}</span>
                        </div>

                        {is_econ && (
                          <div className="flex items-center gap-4 px-5 py-2.5">
                            <div className="flex items-center gap-2.5 w-36 shrink-0">
                              <Ranking size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                              <span className="text-[13px] text-foreground/40">Lifetime Earned</span>
                            </div>
                            <span className="text-[13px] text-foreground/75 tabular-nums">{economy_amount(active.lifetime_earned, is_cash, currency_code)}</span>
                          </div>
                        )}

                        {is_econ && (
                          <div className="flex items-center gap-4 px-5 py-2.5">
                            <div className="flex items-center gap-2.5 w-36 shrink-0">
                              <Wallet size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                              <span className="text-[13px] text-foreground/40">Balance</span>
                            </div>
                            <span className="text-[13px] text-foreground/75 tabular-nums">{economy_amount(active.balance, is_cash, currency_code)}</span>
                          </div>
                        )}

                        <div className="flex items-center gap-4 px-5 py-2.5">
                          <div className="flex items-center gap-2.5 w-36 shrink-0">
                            <LinkIcon size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                            <span className="text-[13px] text-foreground/40">Invite Link</span>
                          </div>
                          {active.invite_url ? (
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[13px] text-foreground/75 truncate">{active.invite_url}</span>
                              <Button
                                isIconOnly
                                size     ="sm"
                                variant  ="ghost"
                                aria-label="Copy invite link"
                                onPress  ={() => copy_value(active.invite_url, 'Invite link')}
                                className="shrink-0"
                              >
                                <Copy size={11} color="currentColor" />
                              </Button>
                            </div>
                          ) : (
                            <span className="text-[13px] text-foreground/75">—</span>
                          )}
                        </div>

                        <div className="flex items-center gap-4 px-5 py-2.5">
                          <div className="flex items-center gap-2.5 w-36 shrink-0">
                            <UserRounded size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                            <span className="text-[13px] text-foreground/40">Joined</span>
                          </div>
                          <span className="text-[13px] text-foreground/75">{joined_text ?? '—'}</span>
                        </div>

                      </div>
                    )}

                    {tab === 'logs' && (
                      <div className="px-5 py-4">
                        {is_econ && logs.length > 0 ? (
                          <Table>
                            <Table.ScrollContainer>
                              <Table.Content aria-label="Wallet activity">
                                <Table.Header>
                                  <Table.Column id="kind"   isRowHeader className="whitespace-nowrap">Type</Table.Column>
                                  <Table.Column id="amount"             className="whitespace-nowrap text-right">Amount</Table.Column>
                                </Table.Header>
                                <Table.Body>
                                  {logs.map(r => (
                                    <Table.Row key={r.id} id={r.id}>
                                      <Table.Cell>
                                        <span className="text-[12px] capitalize text-foreground/45 whitespace-nowrap">{r.kind}</span>
                                      </Table.Cell>
                                      <Table.Cell>
                                        <div className="flex justify-end">
                                          <span className={`text-[12px] tabular-nums whitespace-nowrap ${r.kind === 'earn' || r.kind === 'clawback' || r.kind === 'adjust' ? 'text-emerald-500' : 'text-foreground/70'}`}>
                                            {signed_economy_amount(
                                              r.amount,
                                              r.kind === 'redeem' || r.kind === 'payout',
                                              is_cash,
                                              r.currency_code ?? currency_code,
                                            )}
                                          </span>
                                        </div>
                                      </Table.Cell>
                                    </Table.Row>
                                  ))}
                                </Table.Body>
                              </Table.Content>
                            </Table.ScrollContainer>
                          </Table>
                        ) : (
                          <p className="text-[12px] text-foreground/35 py-4 text-center">No wallet activity yet.</p>
                        )}
                      </div>
                    )}

                    {tab === 'manage' && (
                      <div className="pb-2">
                        <div className="divide-y divide-separator">
                          <button
                            type     ="button"
                            onClick  ={() => copy_value(active.invite_url, 'Invite link')}
                            disabled ={!active.invite_url}
                            className="group flex w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-foreground/[0.03] disabled:opacity-40 disabled:pointer-events-none"
                          >
                            <Copy size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                            <span className="text-[13px] text-foreground/85">Copy invite link</span>
                          </button>
                          {active.invite_url && (
                            <a
                              href     ={active.invite_url}
                              target   ="_blank"
                              rel      ="noreferrer"
                              className="group flex w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-foreground/[0.03]"
                            >
                              <LinkIcon size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                              <span className="text-[13px] text-foreground/85">Open in Discord</span>
                            </a>
                          )}
                          <button
                            type     ="button"
                            onClick  ={() => copy_value(active.discord_id, 'Discord ID')}
                            className="group flex w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-foreground/[0.03]"
                          >
                            <UserRounded size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                            <span className="text-[13px] text-foreground/85">Copy Discord ID</span>
                          </button>
                        </div>
                        <p className="text-[11px] text-foreground/30 px-5 pt-3">Cash payouts are settled from the Payout requests table. Manual balance adjustments are coming soon.</p>
                      </div>
                    )}

                  </AnimatedTabContent>

                </div>
                )
              })()}
            </HuiModal.Dialog>
          </HuiModal.Container>
        </HuiModal.Backdrop>
      </HuiModal>

    </div>
  )

}
