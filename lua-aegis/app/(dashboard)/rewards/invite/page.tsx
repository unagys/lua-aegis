'use client'

// - Invite Rewards tab (sibling of Ad Rewards under /rewards). table-first, multi-project: a stat-card - \\
// - row + a projects table drive the view, per-project config lives in a modal (Overview / Settings    - \\
// - tabs), and the owner audit overview (leaderboard / ledger / payouts) drops in below the list.      - \\

import { useCallback, useEffect, useState } from 'react'
import { UserRounded,
         CheckCircle,
         UsersGroupRounded,
         Wallet,
         Settings,
         Danger }              from '@solar-icons/react'
import { Card }                from '@hui-component/card'
import { Button }              from '@hui-component/button'
import { Table }               from '@hui-component/table'
import { Chip }                from '@hui-component/chip'
import { Skeleton }            from '@hui-component/skeleton'
import { Modal as HuiModal,
         useOverlayState }     from '@hui-component/modal'
import { Xmark }               from '@gravity-ui/icons'
import { useSession }          from '@/components/layout/layout_components'
import InviteRewardsConfig     from '@/app/(dashboard)/rewards/elements/invite_rewards_config'
import InviteRewardsOverview   from '@/app/(dashboard)/rewards/elements/invite_rewards_overview'
import type { invite_overview } from '@/app/(dashboard)/rewards/elements/invite_rewards_overview'
import { invite_currency_format_minor,
         invite_default_cash_currency } from '@/lib/invite/currency'

interface project_opt { uuid: string; name: string }

interface row_cfg {
  enabled        : boolean
  reward_type    : string
  reward_amount  : number
  rate_per_invite: number
  budget_spent   : number
  cash_currency_code: string
}

const __reward_label: Record<string, string> = {
  whitelist_days: 'Whitelist days',
  free_key      : 'Free key',
  discord_role  : 'Discord role',
  points        : 'Points',
  cash          : 'Cash',
}

/**
 * @description human rate string for a project row, e.g. "10 pts / invite", "3 days / invite".
 * @param {row_cfg} c
 * @returns {string}
 */
function rate_text(c: row_cfg): string {

  if (c.reward_type === 'points') return `${c.rate_per_invite} pts / invite`
  if (c.reward_type === 'cash')   return `${invite_currency_format_minor(c.rate_per_invite, c.cash_currency_code)} / invite`
  if (c.reward_type === 'whitelist_days') return `${c.reward_amount} days / invite`
  return `${c.reward_amount} / invite`
}

function distributed_text(value: number, reward_type: string, cash_currency_code: string): string {

  if (reward_type === 'cash') return invite_currency_format_minor(value, cash_currency_code)
  if (reward_type === 'points') return `${value} pts`
  return String(value)

}

/**
 * @description full-page loading skeleton mirroring the Invite Rewards layout (header, stat cards,
 *   projects table). shown while the first project + config fetch is in flight.
 * @returns {JSX.Element}
 */
function PageSkeleton() {

  return (
    <div className="space-y-5">

      <div className="flex items-center justify-between gap-2.5">
        <Skeleton className="h-6 w-40 rounded-lg" />
        <Skeleton className="h-9 w-28 rounded-lg" />
      </div>

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i}>
            <Card.Content className="flex flex-col gap-2.5 px-3 py-3">
              <Skeleton className="h-3.5 w-24 rounded" />
              <Skeleton className="h-8 w-16 rounded-md" />
            </Card.Content>
          </Card>
        ))}
      </div>

      <Card>
        <Card.Header>
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-4 w-24 rounded" />
            <Skeleton className="h-3 w-56 rounded" />
          </div>
        </Card.Header>
        <Card.Content className="p-0">
          <div className="divide-y divide-separator">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-3.5">
                <Skeleton className="h-3.5 flex-1 rounded" />
                <Skeleton className="h-5 w-16 rounded-full" />
                <Skeleton className="h-3.5 w-20 rounded" />
                <Skeleton className="h-8 w-20 rounded-lg" />
              </div>
            ))}
          </div>
        </Card.Content>
      </Card>

      <Card>
        <Card.Header>
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-4 w-20 rounded" />
            <Skeleton className="h-3 w-48 rounded" />
          </div>
        </Card.Header>
        <Card.Content className="p-0">
          <div className="divide-y divide-separator">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-3.5">
                <Skeleton className="size-7 rounded-full shrink-0" />
                <Skeleton className="h-3.5 w-40 rounded" />
                <div className="flex-1" />
                <Skeleton className="h-3.5 w-12 rounded" />
              </div>
            ))}
          </div>
        </Card.Content>
      </Card>

    </div>
  )
}

/**
 * @description Invite Rewards page — table-first multi-project overview with stat cards, a per-project
 *   config modal (Overview / Settings tabs), and the owner audit overview for the selected project.
 * @returns {JSX.Element}
 */
export default function InviteRewardsPage() {

  const { user }        = useSession()
  const config_state    = useOverlayState()

  const [projects, set_projects] = useState<project_opt[]>([])
  const [cfgs, set_cfgs]         = useState<Record<string, row_cfg>>({})
  const [selected, set_selected] = useState<string | null>(null)
  const [ov, set_ov]             = useState<invite_overview | null>(null)
  const [loading, set_loading]   = useState(true)

  // - pull the owner's projects, then each project's invite config for the table rows. - \\
  const load_projects = useCallback(async () => {

    if (!user?.sub) return
    try {
      const res = await fetch(`/api/v3/rewards/${user.sub}`)
      const env = await res.json() as { success: boolean; data?: { projects?: project_opt[] } }
      const list = (env.success && env.data?.projects ? env.data.projects : []).map(p => ({ uuid: p.uuid, name: p.name }))
      set_projects(list)
      set_selected(prev => prev ?? (list[0]?.uuid ?? null))

      const entries = await Promise.all(list.map(async p => {
        try {
          const r = await fetch(`/api/v3/projects/${p.uuid}/invites/config`)
          const j = await r.json()
          if (j?.success) {
            const c = j.data.config
            return [p.uuid, {
              enabled           : c.enabled,
              reward_type       : c.reward_type,
              reward_amount     : c.reward_amount,
              rate_per_invite   : c.rate_per_invite,
              budget_spent      : c.budget_spent,
              cash_currency_code: c.cash_currency_code ?? invite_default_cash_currency,
            }] as const
          }
        } catch { /* - non-fatal, row just shows dashes - */ }
        return null
      }))
      const map: Record<string, row_cfg> = {}
      for (const e of entries) if (e) map[e[0]] = e[1]
      set_cfgs(map)
    } catch {
      // - non-fatal — page shows the empty state. - \\
    } finally {
      set_loading(false)
    }

  }, [user?.sub])

  // - overview (stat cards + audit tables) for the selected project. - \\
  const load_overview = useCallback(async (uuid: string) => {

    try {
      const res  = await fetch(`/api/v3/projects/${uuid}/invites/overview`)
      const json = await res.json()
      if (json?.success) set_ov(json.data as invite_overview)
    } catch {
      set_ov(null)
    }

  }, [])

  useEffect(() => { void load_projects() }, [load_projects])
  useEffect(() => { if (selected) { set_ov(null); void load_overview(selected) } }, [selected, load_overview])

  const on_saved = useCallback(() => {

    config_state.close()
    void load_projects()
    if (selected) void load_overview(selected)

  }, [config_state, load_projects, load_overview, selected])

  const open_config = useCallback((uuid: string) => {

    set_selected(uuid)
    config_state.open()

  }, [config_state])

  const stats = ov?.stats
  const overview_currency = ov && /^[A-Z]{3}$/.test(ov.currency) ? ov.currency : invite_default_cash_currency
  const distributed_value = ov
    ? distributed_text(stats?.points_distributed ?? 0, ov.reward_type, overview_currency)
    : '0'
  const distributed_hint = ov && ov.budget.cap > 0
    ? `of ${distributed_text(ov.budget.cap, ov.reward_type, overview_currency)}`
    : undefined
  const __cards = [
    { label: 'Total invites',  value: stats?.total_invites     ?? 0, icon: <UserRounded      size={14} className="text-foreground/40" color="currentColor" /> },
    { label: 'Qualified',      value: stats?.qualified_invites ?? 0, icon: <CheckCircle      size={14} className="text-emerald-500/70" color="currentColor" />, hint: stats ? `${stats.conversion_pct}% converted` : undefined },
    { label: 'Active inviters',value: stats?.active_inviters   ?? 0, icon: <UsersGroupRounded size={14} className="text-foreground/40" color="currentColor" /> },
    { label: 'Distributed',    value: distributed_value, icon: <Wallet          size={14} className="text-foreground/40" color="currentColor" />, hint: distributed_hint },
  ]

  // - full-page skeleton until the projects + first config fetch resolves. - \\
  if (loading) return <PageSkeleton />

  return (
    <div className="space-y-5">

      {/* - page header - */}
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <UserRounded size={18} className="text-foreground/50" color="currentColor" />
          <span className="text-base font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
            Invite Rewards
          </span>
        </div>
        <Button variant="primary" onPress={() => selected && open_config(selected)} isDisabled={!selected}>
          <Settings size={15} color="currentColor" /> Configure
        </Button>
      </div>

      {/* - stat cards (selected project) - */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {__cards.map(card => (
          <Card key={card.label}>
            <Card.Content className="flex flex-col gap-2 px-3 py-3">
              <div className="flex items-center gap-1.5">
                {card.icon}
                <span className="text-xs text-foreground/40">{card.label}</span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-[2rem] font-medium tracking-tight leading-none text-foreground">{card.value}</span>
                {card.hint && <span className="text-[11px] text-foreground/35">{card.hint}</span>}
              </div>
            </Card.Content>
          </Card>
        ))}
      </div>

      {/* - budget exhausted banner (economy only) - */}
      {ov?.budget.exhausted && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/20 bg-amber-500/[0.06] px-3.5 py-3 text-[13px] text-amber-500">
          <Danger size={15} color="currentColor" />
          Budget exhausted — new invites still qualify but won&apos;t pay out until you raise the cap.
        </div>
      )}

      {/* - projects table (table-first, multi-project). selecting a row focuses that project. - */}
      <Card>
        <Card.Header>
          <div className="flex flex-col gap-0.5">
            <Card.Title style={{ letterSpacing: '-0.3px' }}>Projects</Card.Title>
            <Card.Description>Invite reward setup across your projects</Card.Description>
          </div>
        </Card.Header>
        <Card.Content className="p-0">
          {projects.length === 0 ? (
            <div className="px-4 py-6 text-xs text-foreground/40">Create a project first — invite rewards are configured per project.</div>
          ) : (
            <Table>
              <Table.ScrollContainer>
                <Table.Content
                  aria-label        ="Projects"
                  selectionMode     ="single"
                  selectionBehavior ="replace"
                  selectedKeys      ={selected ? new Set([selected]) : new Set()}
                  onSelectionChange ={keys => { if (keys === 'all') return; const k = Array.from(keys)[0]; if (k) set_selected(String(k)) }}
                >
                  <Table.Header>
                    <Table.Column id="name"   isRowHeader className="whitespace-nowrap">Project</Table.Column>
                    <Table.Column id="status"             className="whitespace-nowrap">Status</Table.Column>
                    <Table.Column id="reward"             className="whitespace-nowrap">Reward type</Table.Column>
                    <Table.Column id="rate"               className="whitespace-nowrap">Rate</Table.Column>
                    <Table.Column id="dist"               className="whitespace-nowrap">Distributed</Table.Column>
                    <Table.Column id="act"                className="w-28 whitespace-nowrap text-right">Actions</Table.Column>
                  </Table.Header>
                  <Table.Body>
                    {projects.map(p => {
                      const c = cfgs[p.uuid]
                      return (
                        <Table.Row key={p.uuid} id={p.uuid}>
                          <Table.Cell>
                            <span className="text-[12.5px] font-medium text-foreground/80">{p.name}</span>
                          </Table.Cell>
                          <Table.Cell>
                            {c ? (
                              <Chip size="sm" variant="soft" color={c.enabled ? 'success' : 'default'}>
                                {c.enabled ? 'Enabled' : 'Disabled'}
                              </Chip>
                            ) : <span className="text-foreground/25">—</span>}
                          </Table.Cell>
                          <Table.Cell>
                            <span className="text-[12px] text-foreground/60 whitespace-nowrap">{c ? (__reward_label[c.reward_type] ?? c.reward_type) : '—'}</span>
                          </Table.Cell>
                          <Table.Cell>
                            <span className="text-[12px] tabular-nums text-foreground/60 whitespace-nowrap">{c ? rate_text(c) : '—'}</span>
                          </Table.Cell>
                          <Table.Cell>
                            <span className="text-[12px] tabular-nums text-foreground/60">
                              {c ? distributed_text(c.budget_spent, c.reward_type, c.cash_currency_code) : '—'}
                            </span>
                          </Table.Cell>
                          <Table.Cell>
                            <div className="flex justify-end">
                              <Button size="sm" variant="secondary" onPress={() => open_config(p.uuid)}>Configure</Button>
                            </div>
                          </Table.Cell>
                        </Table.Row>
                      )
                    })}
                  </Table.Body>
                </Table.Content>
              </Table.ScrollContainer>
            </Table>
          )}
        </Card.Content>
      </Card>

      {/* - owner audit overview for the selected project (leaderboard / ledger / payouts). - */}
      {selected && ov && <InviteRewardsOverview key={`ov-${selected}`} projectUuid={selected} data={ov} onSettled={() => { void load_overview(selected) }} />}

      {/* - per-project config modal — same shell as ManageUsersModal: frosted close, fixed header,  - */}
      {/* - scroll-inside body, glass border. holds the Overview / Settings tabbed config component.   - */}
      <HuiModal state={config_state}>
        <HuiModal.Backdrop isDismissable>
          <HuiModal.Container placement="center">
            <HuiModal.Dialog className="!p-0 overflow-hidden liquid-glass-border sm:!max-w-[660px] max-h-[calc(100dvh-2rem)] sm:max-h-[640px] flex flex-col">
              {selected && (
                <div className="flex flex-col relative flex-1 min-h-0">

                  {/* - close button: absolute top-right, frosted-glass - */}
                  <Button
                    isIconOnly
                    variant   ="ghost"
                    size      ="sm"
                    aria-label="Close"
                    onPress   ={config_state.close}
                    className ="absolute top-3 right-3 z-20 bg-default/40 backdrop-blur-md hover:bg-default/65 liquid-glass-border"
                  >
                    <Xmark />
                  </Button>

                  {/* - fixed header (pr-10 leaves room for the close button) - */}
                  <div className="px-5 pt-5 pb-3 pr-10">
                    <p className="text-[15px] font-medium text-foreground/90" style={{ letterSpacing: '-0.2px' }}>Configure Invite Rewards</p>
                    <p className="text-[12px] text-foreground/45 mt-0.5 leading-relaxed">Set how members earn and redeem invite rewards for this project.</p>
                  </div>

                  {/* - scroll-inside body - */}
                  <div className="overflow-y-auto px-5 pb-5" style={{ maxHeight: 'min(560px, calc(100dvh - 160px))' }}>
                    <InviteRewardsConfig key={selected} projectUuid={selected} bare onSaved={on_saved} />
                  </div>

                </div>
              )}
            </HuiModal.Dialog>
          </HuiModal.Container>
        </HuiModal.Backdrop>
      </HuiModal>

    </div>
  )

}
