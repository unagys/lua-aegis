'use client'

// - self-contained Invite Rewards config for a single project. owns its own fetch + save so it can drop  - \\
// - into the /rewards/invite tab (project chosen by the parent page) without threading fields through a  - \\
// - shared editor context. talks to /api/v3/projects/:uuid/invites/config.                               - \\

import { useCallback, useEffect, useState } from 'react'
import { motion }               from 'motion/react'
import { Copy, CheckCircle }     from '@solar-icons/react'
import { csrf_fetch }            from '@/lib/utils'
import { Card }                  from '@hui-component/card'
import { Input, TextArea }       from '@hui-component/input'
import { Switch }                from '@hui-component/switch'
import { Button }                from '@hui-component/button'
import { Tabs }                  from '@hui-component/tabs'
import { Skeleton }              from '@hui-component/skeleton'
import { toast }                 from '@hui-component/toast'

type qualify_mode = 'join' | 'redeem' | 'redeem_exec'
type reward_type  = 'whitelist_days' | 'free_key' | 'discord_role' | 'points' | 'cash'
type redeem_type  = 'whitelist_days' | 'free_key' | 'discord_role'

interface invite_cfg {
  enabled                     : boolean
  slug                        : string | null
  qualify_mode                : qualify_mode
  reward_type                 : reward_type
  reward_amount               : number
  per_inviter_cap             : number
  min_invitee_account_age_days: number
  reward_role_id              : string | null
  rules_text                  : string | null
  invite_channel_id           : string | null
  page_url                    : string | null
  reward_currency             : 'points' | 'cash'
  rate_per_invite             : number
  redeem_reward_type          : redeem_type
  points_per_unit             : number
  budget_cap                  : number
  budget_spent                : number
  payout_enabled              : boolean
  min_payout_threshold        : number
  maturation_days             : number
}

// - only join + redeem are wired end-to-end today; redeem_exec (pay on first execution) is reserved in - \\
// -  the schema but has no exec trigger yet, so it's intentionally not selectable here.                  - \\
const __qualify_opts: { key: qualify_mode; label: string }[] = [
  { key: 'redeem', label: 'On key redeem' },
  { key: 'join',   label: 'On server join' },
]

const __reward_opts: { key: reward_type; label: string }[] = [
  { key: 'whitelist_days', label: 'Whitelist days' },
  { key: 'free_key',       label: 'Free key' },
  { key: 'discord_role',   label: 'Discord role' },
  { key: 'points',         label: 'Points' },
  { key: 'cash',           label: 'Cash' },
]

const __redeem_opts: { key: redeem_type; label: string }[] = [
  { key: 'whitelist_days', label: 'Whitelist days' },
  { key: 'free_key',       label: 'Free key' },
  { key: 'discord_role',   label: 'Discord role' },
]

// - segmented control via heroui Tabs — selection slides with an animated indicator. - \\
function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { key: T; label: string }[]; onChange: (v: T) => void }) {

  return (
    <Tabs selectedKey={value} onSelectionChange={k => onChange(String(k) as T)}>
      <Tabs.ListContainer>
        <Tabs.List
          aria-label="options"
          className="w-fit flex-wrap overflow-hidden *:h-7 *:w-fit *:px-3 *:text-xs *:font-medium *:data-[selected=true]:text-accent-foreground"
        >
          {options.map(o => (
            <Tabs.Tab key={o.key} id={o.key}>
              {o.label}
              <Tabs.Indicator className="bg-accent" />
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs.ListContainer>
    </Tabs>
  )

}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-foreground/50">
        {label}
        {hint && <span className="font-normal text-foreground/30 ml-1.5">{hint}</span>}
      </p>
      {children}
    </div>
  )
}

// - a labelled settings group. the first section drops the top divider so the panel doesn't lead with a rule. - \\
function Section({ title, first, children }: { title: string; first?: boolean; children: React.ReactNode }) {
  return (
    <div className={first ? 'space-y-4' : 'space-y-4 border-t border-foreground/[0.06] pt-5'}>
      <p className="text-[15px] font-semibold text-foreground/90" style={{ letterSpacing: '-0.2px' }}>{title}</p>
      {children}
    </div>
  )
}

/**
 * @description Invite Rewards config editor for a single project. fetches + saves the per-project
 *   invite reward config and re-fetches whenever the selected project changes.
 * @param {{ projectUuid: string; bare?: boolean; onSaved?: () => void }} props - the project whose
 *   invite config is being edited. `bare` drops the outer Card so it can sit inside a modal; `onSaved`
 *   fires after a successful save so a parent can close the modal and refresh.
 * @returns {JSX.Element}
 */
export default function InviteRewardsConfig({ projectUuid, bare = false, onSaved }: { projectUuid: string; bare?: boolean; onSaved?: () => void }) {

  const [cfg, set_cfg]       = useState<invite_cfg | null>(null)
  const [loading, set_load]  = useState(true)
  const [saving, set_saving] = useState(false)
  const [copied, set_copied] = useState(false)

  useEffect(() => {

    if (!projectUuid) return
    let alive = true
    set_load(true)
    void (async () => {
      try {
        const res  = await csrf_fetch(`/api/v3/projects/${projectUuid}/invites/config`)
        const json = await res.json()
        if (alive && json?.success) set_cfg(json.data.config as invite_cfg)
      } catch {
        // - non-fatal — the card just stays in its loading skeleton. - \\
      } finally {
        if (alive) set_load(false)
      }
    })()
    return () => { alive = false }

  }, [projectUuid])

  const patch = useCallback(<K extends keyof invite_cfg>(k: K, v: invite_cfg[K]) => {
    set_cfg(prev => prev ? { ...prev, [k]: v } : prev)
  }, [])

  const save = useCallback(async () => {

    if (!cfg) return
    set_saving(true)
    try {
      const res = await csrf_fetch(`/api/v3/projects/${projectUuid}/invites/config`, {
        method : 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({
          enabled                     : cfg.enabled,
          qualify_mode                : cfg.qualify_mode,
          reward_type                 : cfg.reward_type,
          reward_amount               : cfg.reward_amount,
          per_inviter_cap             : cfg.per_inviter_cap,
          min_invitee_account_age_days: cfg.min_invitee_account_age_days,
          reward_role_id              : cfg.reward_role_id || null,
          rules_text                  : cfg.rules_text || null,
          invite_channel_id           : cfg.invite_channel_id || null,
          rate_per_invite             : cfg.rate_per_invite,
          redeem_reward_type          : cfg.redeem_reward_type,
          points_per_unit             : cfg.points_per_unit,
          budget_cap                  : cfg.budget_cap,
          payout_enabled              : cfg.payout_enabled,
          min_payout_threshold        : cfg.min_payout_threshold,
          maturation_days             : cfg.maturation_days,
        }),
      })
      const json = await res.json()
      if (json?.success) {
        set_cfg(json.data.config as invite_cfg)
        toast.success('Invite rewards saved')
        onSaved?.()
      } else {
        toast.danger(json?.error ?? 'Failed to save')
      }
    } catch {
      toast.danger('Failed to save')
    } finally {
      set_saving(false)
    }

  }, [cfg, projectUuid, onSaved])

  const copy_url = useCallback(async (url: string) => {
    try { await navigator.clipboard.writeText(url); set_copied(true); setTimeout(() => set_copied(false), 1500) } catch { /* - clipboard blocked - */ }
  }, [])

  if (loading || !cfg) {
    const __sk = (
      <div className={bare ? 'space-y-5' : 'px-4 py-4 space-y-5'}>

        {/* - enable toggle row - */}
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <Skeleton className="h-4 w-40 rounded" />
            <Skeleton className="h-3 w-64 rounded" />
          </div>
          <Skeleton className="h-6 w-11 rounded-full shrink-0" />
        </div>

        {/* - invite page url - */}
        <div className="flex items-center gap-2">
          <Skeleton className="h-10 w-full rounded-xl" />
          <Skeleton className="h-10 w-10 rounded-xl shrink-0" />
        </div>

        {/* - reward type segmented - */}
        <div className="space-y-2">
          <Skeleton className="h-3 w-20 rounded" />
          <Skeleton className="h-8 w-72 rounded-xl" />
        </div>

        {/* - two-column fields - */}
        <div className="grid grid-cols-2 gap-4">
          {[0, 1].map(i => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-3 w-24 rounded" />
              <Skeleton className="h-10 w-full rounded-xl" />
            </div>
          ))}
        </div>

        {/* - rate & payout panel - */}
        <div className="rounded-xl bg-foreground/[0.03] p-4 space-y-4">
          <Skeleton className="h-3 w-24 rounded" />
          <div className="grid grid-cols-2 gap-4">
            {[0, 1].map(i => (
              <div key={i} className="space-y-2">
                <Skeleton className="h-3 w-20 rounded" />
                <Skeleton className="h-10 w-full rounded-xl" />
              </div>
            ))}
          </div>
        </div>

        {/* - qualifies segmented - */}
        <div className="space-y-2">
          <Skeleton className="h-3 w-16 rounded" />
          <Skeleton className="h-8 w-52 rounded-xl" />
        </div>

        {/* - save action - */}
        <div className="flex justify-end pt-2">
          <Skeleton className="h-9 w-40 rounded-xl" />
        </div>

      </div>
    )

    return bare ? __sk : <Card>{__sk}</Card>
  }

  // - overview section: enable toggle + public invite page link. - \\
  const __overview = (
    <div className="space-y-5">

        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground/80">Enable invite rewards</p>
            <p className="text-xs text-foreground/35 mt-0.5 leading-relaxed">Members earn rewards for inviting friends who become real users.</p>
          </div>
          <Switch isSelected={cfg.enabled} onChange={v => patch('enabled', v)} className="shrink-0">
            <Switch.Control><Switch.Thumb /></Switch.Control>
          </Switch>
        </div>

        {cfg.page_url && (
          <div className="space-y-2">
            <p className="text-xs font-medium text-foreground/50">Invite page link<span className="font-normal text-foreground/30 ml-1.5">share this with members</span></p>
            <div className="flex items-center gap-2">
              <Input readOnly value={cfg.page_url} className="bg-foreground/[0.04] w-full" />
              <Button isIconOnly variant="secondary" onPress={() => copy_url(cfg.page_url as string)} aria-label="Copy invite page link">
                {copied ? <CheckCircle size={16} /> : <Copy size={16} />}
              </Button>
            </div>
          </div>
        )}

    </div>
  )

  // - settings section: reward economy knobs + qualify + anti-abuse + rules. - \\
  const __settings = (
    <div className="space-y-5">

        <Section title="Reward" first>
          <Field label="Reward type">
            <Segmented value={cfg.reward_type} options={__reward_opts} onChange={v => patch('reward_type', v)} />
          </Field>

          <div className="grid grid-cols-2 gap-4">
          {cfg.reward_type === 'points' || cfg.reward_type === 'cash' ? (
            <Field label={cfg.reward_type === 'cash' ? 'Rate per invite' : 'Points per invite'} hint={cfg.reward_type === 'cash' ? 'minor units, e.g. cents' : 'points'}>
              <Input type="number" value={String(cfg.rate_per_invite)} onChange={e => patch('rate_per_invite', Number(e.target.value))} className="bg-foreground/[0.04] w-full" />
            </Field>
          ) : (
            <Field label={cfg.reward_type === 'whitelist_days' ? 'Days per invite' : 'Reward amount'}>
              <Input type="number" value={String(cfg.reward_amount)} onChange={e => patch('reward_amount', Number(e.target.value))} className="bg-foreground/[0.04] w-full" />
            </Field>
          )}
          <Field label="Per-inviter cap" hint="0 = no cap">
            <Input type="number" value={String(cfg.per_inviter_cap)} onChange={e => patch('per_inviter_cap', Number(e.target.value))} className="bg-foreground/[0.04] w-full" />
          </Field>
          </div>
        </Section>

        {/* - economy (rate & payout) — only for the points / cash currencies. owner-funded via a budget cap. - */}
        {(cfg.reward_type === 'points' || cfg.reward_type === 'cash') && (
          <Section title="Rate &amp; Payout">
            <div className="grid grid-cols-2 gap-4">
              <Field label="Budget cap" hint={cfg.reward_type === 'cash' ? 'required — owner funded' : '0 = unlimited'}>
                <Input type="number" value={String(cfg.budget_cap)} onChange={e => patch('budget_cap', Number(e.target.value))} className="bg-foreground/[0.04] w-full" />
              </Field>
              <Field label="Budget spent" hint="read-only">
                <Input readOnly value={String(cfg.budget_spent)} className="bg-foreground/[0.04] w-full opacity-70" />
              </Field>
            </div>

            {cfg.budget_cap > 0 && cfg.budget_spent >= cfg.budget_cap && (
              <p className="text-[11.5px] text-amber-500">Budget exhausted — new invites qualify but won&apos;t pay out until you raise the cap.</p>
            )}

            {cfg.reward_type === 'points' && (
              <div className="grid grid-cols-2 gap-4">
                <Field label="Redeem into">
                  <Segmented value={cfg.redeem_reward_type} options={__redeem_opts} onChange={v => patch('redeem_reward_type', v)} />
                </Field>
                <Field label="Points per unit" hint="cost of 1 day / key / role">
                  <Input type="number" value={String(cfg.points_per_unit)} onChange={e => patch('points_per_unit', Number(e.target.value))} className="bg-foreground/[0.04] w-full" />
                </Field>
              </div>
            )}

            {cfg.reward_type === 'cash' && (
              <>
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground/80">Enable cash payout</p>
                    <p className="text-xs text-foreground/35 mt-0.5 leading-relaxed">Inviters can request a payout once their balance matures. You settle payouts manually — connect PayPal to automate later.</p>
                  </div>
                  <Switch isSelected={cfg.payout_enabled} onChange={v => patch('payout_enabled', v)} className="shrink-0">
                    <Switch.Control><Switch.Thumb /></Switch.Control>
                  </Switch>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Maturation" hint="days held before payout">
                    <Input type="number" value={String(cfg.maturation_days)} onChange={e => patch('maturation_days', Number(e.target.value))} className="bg-foreground/[0.04] w-full" />
                  </Field>
                  <Field label="Min payout" hint="minor units">
                    <Input type="number" value={String(cfg.min_payout_threshold)} onChange={e => patch('min_payout_threshold', Number(e.target.value))} className="bg-foreground/[0.04] w-full" />
                  </Field>
                </div>
              </>
            )}
          </Section>
        )}

        <Section title="Qualification">
          <Field label="Qualifies">
            <Segmented value={cfg.qualify_mode} options={__qualify_opts} onChange={v => patch('qualify_mode', v)} />
          </Field>

          <div className="grid grid-cols-2 gap-4">
          <Field label="Min account age" hint="days">
            <Input type="number" value={String(cfg.min_invitee_account_age_days)} onChange={e => patch('min_invitee_account_age_days', Number(e.target.value))} className="bg-foreground/[0.04] w-full" />
          </Field>
          {(cfg.reward_type === 'discord_role' || (cfg.reward_type === 'points' && cfg.redeem_reward_type === 'discord_role')) && (
            <Field label="Reward role ID">
              <Input value={cfg.reward_role_id ?? ''} onChange={e => patch('reward_role_id', e.target.value)} placeholder="Discord role id" className="bg-foreground/[0.04] w-full" />
            </Field>
          )}
          </div>
        </Section>

        <Section title="Invite Page">
          <Field label="Invite channel ID" hint="optional — defaults to the panel channel">
            <Input value={cfg.invite_channel_id ?? ''} onChange={e => patch('invite_channel_id', e.target.value)} placeholder="Discord channel id" className="bg-foreground/[0.04] w-full" />
          </Field>

          <Field label="Rules & Requirements" hint="shown on the invite page">
            <TextArea value={cfg.rules_text ?? ''} onChange={e => patch('rules_text', e.target.value)} rows={4} placeholder="Explain your invite rules to members…" className="bg-foreground/[0.04] w-full resize-none" />
          </Field>
        </Section>

    </div>
  )

  // - the two sections live under animated Overview / Settings tabs; Save is shared below both. - \\
  const __body = (
    <div className={bare ? 'space-y-5' : 'px-4 py-4 space-y-5'}>

      <Tabs defaultSelectedKey="overview">
        <Tabs.ListContainer>
          <Tabs.List
            aria-label="Config sections"
            className="w-fit overflow-hidden *:h-8 *:w-fit *:px-4 *:text-[13px] *:font-medium *:data-[selected=true]:text-accent-foreground"
          >
            <Tabs.Tab id="overview">Overview<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
            <Tabs.Tab id="settings">Settings<Tabs.Indicator className="bg-accent" /></Tabs.Tab>
          </Tabs.List>
        </Tabs.ListContainer>
        <Tabs.Panel id="overview" className="pt-5">
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18, ease: 'easeOut' }}>
            {__overview}
          </motion.div>
        </Tabs.Panel>
        <Tabs.Panel id="settings" className="pt-5">
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18, ease: 'easeOut' }}>
            {__settings}
          </motion.div>
        </Tabs.Panel>
      </Tabs>

      <div className="flex justify-end pt-2">
        <Button variant="primary" onPress={save} isDisabled={saving}>{saving ? 'Saving…' : 'Save invite rewards'}</Button>
      </div>

    </div>
  )

  return bare ? __body : <Card>{__body}</Card>

}
