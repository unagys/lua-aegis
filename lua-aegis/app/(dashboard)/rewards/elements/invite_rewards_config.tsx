'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AltArrowRight,
         CheckCircle,
         Copy,
         DangerCircle }                        from '@solar-icons/react'
import { csrf_fetch }                          from '@/lib/utils'
import { invite_currency_fraction_digits,
         invite_currency_major_to_minor,
         invite_currency_minor_to_major,
         invite_currency_options,
         invite_default_cash_currency }        from '@/lib/invite/currency'
import { Accordion }                           from '@hui-component/accordion'
import { Button }                              from '@hui-component/button'
import { Card }                                from '@hui-component/card'
import { Input, TextArea }                     from '@hui-component/input'
import { Select, ListBox }                     from '@hui-component/select'
import { Skeleton }                            from '@hui-component/skeleton'
import { Switch }                              from '@hui-component/switch'
import { Tabs }                                from '@hui-component/tabs'
import { toast }                               from '@hui-component/toast'

type qualify_mode = 'join' | 'redeem' | 'redeem_exec'
type reward_type  = 'whitelist_days' | 'free_key' | 'discord_role' | 'points' | 'cash'
type redeem_type  = 'whitelist_days' | 'free_key' | 'discord_role'

interface panel_target {
  ready     : boolean
  guild_id  : string | null
  channel_id: string | null
}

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
  cash_currency_code          : string
  cash_currency_locked        : boolean
  panel_target                : panel_target
}

interface cash_errors {
  reward: string | null
  budget: string | null
}

const __qualify_options: { key: qualify_mode; label: string }[] = [
  { key: 'redeem', label: 'On key redeem' },
  { key: 'join',   label: 'On server join' },
]

const __reward_options: { key: reward_type; label: string }[] = [
  { key: 'whitelist_days', label: 'Whitelist days' },
  { key: 'free_key',       label: 'Free key' },
  { key: 'discord_role',   label: 'Discord role' },
  { key: 'points',         label: 'Points' },
  { key: 'cash',           label: 'Cash' },
]

const __redeem_options: { key: redeem_type; label: string }[] = [
  { key: 'whitelist_days', label: 'Whitelist days' },
  { key: 'free_key',       label: 'Free key' },
  { key: 'discord_role',   label: 'Discord role' },
]

function Segmented<T extends string>({
  value,
  options,
  on_change,
}: {
  value    : T
  options  : { key: T; label: string }[]
  on_change: (value: T) => void
}) {

  return (
    <Tabs selectedKey={value} onSelectionChange={key => on_change(String(key) as T)}>
      <Tabs.ListContainer>
        <Tabs.List
          aria-label="Options"
          className="w-fit flex-wrap overflow-hidden *:h-7 *:w-fit *:px-3 *:text-xs *:font-medium *:data-[selected=true]:text-accent-foreground"
        >
          {options.map(option => (
            <Tabs.Tab key={option.key} id={option.key}>
              {option.label}
              <Tabs.Indicator className="bg-accent" />
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs.ListContainer>
    </Tabs>
  )

}

function Field({
  label,
  hint,
  error,
  children,
}: {
  label   : string
  hint?   : string
  error?  : string | null
  children: React.ReactNode
}) {

  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-foreground/50">
        {label}
        {hint ? <span className="ml-1.5 font-normal text-foreground/30">{hint}</span> : null}
      </p>
      {children}
      {error ? <p role="alert" className="text-[11.5px] leading-relaxed text-danger">{error}</p> : null}
    </div>
  )

}

function validate_major_amount(value: string, currency_code: string, label: string): string | null {

  const normalized = value.trim()
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return `Enter a valid ${label.toLowerCase()}.`

  const fraction_digits = invite_currency_fraction_digits(currency_code)
  const decimals        = normalized.split('.')[1]?.length ?? 0
  if (decimals > fraction_digits) {
    return fraction_digits === 0
      ? `${currency_code} only accepts whole amounts.`
      : `${currency_code} accepts up to ${fraction_digits} decimal places.`
  }

  try {
    if (invite_currency_major_to_minor(normalized, currency_code) <= 0) {
      return `${label} must be greater than zero.`
    }
  } catch {
    return `${label} is outside the supported range.`
  }

  return null

}

function loading_body(bare: boolean): React.ReactNode {

  const content = (
    <div className={bare ? 'space-y-5' : 'space-y-5 px-4 py-4'}>
      <Skeleton className="h-16 w-full rounded-xl" />
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-2">
          <Skeleton className="h-4 w-40 rounded" />
          <Skeleton className="h-3 w-64 rounded" />
        </div>
        <Skeleton className="h-6 w-11 shrink-0 rounded-full" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-3 w-20 rounded" />
        <Skeleton className="h-8 w-72 rounded-xl" />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Skeleton className="h-16 w-full rounded-xl" />
        <Skeleton className="h-16 w-full rounded-xl" />
      </div>
      <Skeleton className="h-11 w-full rounded-xl" />
      <div className="flex justify-end">
        <Skeleton className="h-9 w-40 rounded-xl" />
      </div>
    </div>
  )

  return bare ? content : <Card>{content}</Card>

}

/**
 * @description Renders the compact Invite Rewards setup for one project and converts cash inputs from
 *   normal currency amounts into the API's integer storage representation.
 * @param {{ projectUuid: string; bare?: boolean; onSaved?: () => void }} props
 * @returns {JSX.Element}
 */
export default function InviteRewardsConfig({
  projectUuid,
  bare = false,
  onSaved,
}: {
  projectUuid: string
  bare?      : boolean
  onSaved?   : () => void
}) {

  const [cfg, set_cfg]                     = useState<invite_cfg | null>(null)
  const [loading, set_loading]             = useState(true)
  const [saving, set_saving]               = useState(false)
  const [copied, set_copied]               = useState(false)
  const [cash_reward, set_cash_reward]     = useState('0')
  const [cash_budget, set_cash_budget]     = useState('0')
  const [cash_min_payout, set_min_payout]  = useState('0')
  const [cash_touched, set_cash_touched]   = useState(false)
  const [server_cash_errors, set_cash_err] = useState<cash_errors>({ reward: null, budget: null })

  const apply_config = useCallback((next: invite_cfg) => {

    const currency_code = (next.cash_currency_code || invite_default_cash_currency).toUpperCase()
    const normalized    = {
      ...next,
      enabled           : next.panel_target.ready ? next.enabled : false,
      cash_currency_code: currency_code,
    }

    set_cfg(normalized)
    set_cash_reward(invite_currency_minor_to_major(normalized.rate_per_invite, currency_code))
    set_cash_budget(invite_currency_minor_to_major(normalized.budget_cap, currency_code))
    set_min_payout(invite_currency_minor_to_major(normalized.min_payout_threshold, currency_code))
    set_cash_touched(false)
    set_cash_err({ reward: null, budget: null })

  }, [])

  useEffect(() => {

    if (!projectUuid) return
    let alive = true
    set_loading(true)

    void (async () => {
      try {
        const response = await csrf_fetch(`/api/v3/projects/${projectUuid}/invites/config`)
        const json     = await response.json()
        if (alive && json?.success) apply_config(json.data.config as invite_cfg)
      } catch {
        // - Loading failures are non-fatal; the modal keeps its skeleton. - \\
      } finally {
        if (alive) set_loading(false)
      }
    })()

    return () => { alive = false }

  }, [apply_config, projectUuid])

  const patch = useCallback(<K extends keyof invite_cfg>(key: K, value: invite_cfg[K]) => {
    set_cfg(previous => previous ? { ...previous, [key]: value } : previous)
  }, [])

  const change_reward_type = useCallback((value: reward_type) => {

    set_cfg(previous => previous ? {
      ...previous,
      reward_type   : value,
      qualify_mode  : value === 'cash' && previous.qualify_mode === 'join' ? 'redeem' : previous.qualify_mode,
      payout_enabled: value === 'cash' ? previous.payout_enabled : false,
    } : previous)

  }, [])

  const currency_options = useMemo(() => invite_currency_options(), [])
  const currency_locked  = cfg?.cash_currency_locked ?? false

  const cash_errors = useMemo<cash_errors>(() => {

    if (!cfg || cfg.reward_type !== 'cash') return { reward: null, budget: null }

    const reward_error = validate_major_amount(cash_reward, cfg.cash_currency_code, 'Reward per invite')
    const budget_error = validate_major_amount(cash_budget, cfg.cash_currency_code, 'Maximum total payout')
    if (reward_error || budget_error) return { reward: reward_error, budget: budget_error }

    const reward_minor = invite_currency_major_to_minor(cash_reward, cfg.cash_currency_code)
    const budget_minor = invite_currency_major_to_minor(cash_budget, cfg.cash_currency_code)
    return {
      reward: null,
      budget: budget_minor < reward_minor ? 'Maximum total payout must cover at least one reward.' : null,
    }

  }, [cash_budget, cash_reward, cfg])

  const visible_cash_errors = cash_touched
    ? {
        reward: server_cash_errors.reward ?? cash_errors.reward,
        budget: server_cash_errors.budget ?? cash_errors.budget,
      }
    : server_cash_errors

  const save = useCallback(async () => {

    if (!cfg) return

    set_cash_err({ reward: null, budget: null })
    if (cfg.reward_type === 'cash') {
      set_cash_touched(true)
      if (cash_errors.reward || cash_errors.budget) return
    }

    let rate_per_invite      = cfg.rate_per_invite
    let budget_cap           = cfg.budget_cap
    let min_payout_threshold = cfg.min_payout_threshold

    if (cfg.reward_type === 'cash') {
      rate_per_invite = invite_currency_major_to_minor(cash_reward, cfg.cash_currency_code)
      budget_cap      = invite_currency_major_to_minor(cash_budget, cfg.cash_currency_code)
      try {
        min_payout_threshold = invite_currency_major_to_minor(cash_min_payout, cfg.cash_currency_code)
      } catch {
        toast.danger('Minimum payout is invalid')
        return
      }
    }

    set_saving(true)
    try {
      const response = await csrf_fetch(`/api/v3/projects/${projectUuid}/invites/config`, {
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
          rate_per_invite,
          redeem_reward_type          : cfg.redeem_reward_type,
          points_per_unit             : cfg.points_per_unit,
          budget_cap,
          payout_enabled              : cfg.payout_enabled,
          min_payout_threshold,
          maturation_days             : cfg.maturation_days,
          cash_currency_code          : cfg.cash_currency_code,
        }),
      })
      const json = await response.json()

      if (json?.success) {
        apply_config(json.data.config as invite_cfg)
        toast.success('Invite rewards saved')
        onSaved?.()
        return
      }

      if (json?.code === 'PROJECT_PANEL_REQUIRED') {
        patch('enabled', false)
        toast.danger('Set up a project panel before enabling Invite Rewards')
        return
      }

      if (json?.code === 'INVALID_CASH_RATE') {
        set_cash_err(previous => ({ ...previous, reward: json?.error ?? 'Reward per invite is invalid.' }))
        return
      }

      if (json?.code === 'INVALID_CASH_BUDGET') {
        set_cash_err(previous => ({ ...previous, budget: json?.error ?? 'Maximum total payout is invalid.' }))
        return
      }

      if (json?.code === 'CASH_CURRENCY_LOCKED') {
        toast.danger('Cash currency is locked because rewards have already been distributed')
        return
      }

      toast.danger(json?.error ?? 'Failed to save')
    } catch {
      toast.danger('Failed to save')
    } finally {
      set_saving(false)
    }

  }, [apply_config, cash_budget, cash_errors, cash_min_payout, cash_reward, cfg, onSaved, patch, projectUuid])

  const copy_url = useCallback(async (url: string) => {

    try {
      await navigator.clipboard.writeText(url)
      set_copied(true)
      setTimeout(() => set_copied(false), 1500)
    } catch {
      // - Browsers may block clipboard access outside a trusted user gesture. - \\
    }

  }, [])

  if (loading || !cfg) return loading_body(bare)

  const panel_ready = cfg.panel_target.ready
  const content = (
    <div className={bare ? 'space-y-5' : 'space-y-5 px-4 py-4'}>
      <div
        className={panel_ready
          ? 'flex items-start gap-3 rounded-xl border border-success/15 bg-success/[0.06] px-3.5 py-3'
          : 'flex items-start gap-3 rounded-xl border border-warning/15 bg-warning/[0.06] px-3.5 py-3'}
      >
        {panel_ready
          ? <CheckCircle size={18} color="currentColor" className="mt-0.5 shrink-0 text-success" />
          : <DangerCircle size={18} color="currentColor" className="mt-0.5 shrink-0 text-warning" />}
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-foreground/80">
            {panel_ready ? 'Project panel connected' : 'Project panel required'}
          </p>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-foreground/40">
            {panel_ready
              ? 'Invites will use the Discord panel already connected to this project.'
              : 'Set up a Discord panel for this project before enabling Invite Rewards.'}
          </p>
        </div>
        {!panel_ready ? (
          <Button
            size="sm"
            variant="secondary"
            className="shrink-0"
            onPress={() => window.location.assign('/integrations/discord')}
          >
            Open integrations <AltArrowRight size={13} color="currentColor" />
          </Button>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground/80">Enable invite rewards</p>
          <p className="mt-0.5 text-xs leading-relaxed text-foreground/35">
            Members earn rewards when invited friends become real users.
          </p>
        </div>
        <Switch
          aria-label="Enable invite rewards"
          isSelected={cfg.enabled}
          isDisabled={!panel_ready}
          onChange={value => patch('enabled', value)}
          className="shrink-0"
        >
          <Switch.Control><Switch.Thumb /></Switch.Control>
        </Switch>
      </div>

      {cfg.page_url ? (
        <Field label="Invite page link" hint="share this with members">
          <div className="flex items-center gap-2">
            <Input readOnly value={cfg.page_url} className="w-full bg-foreground/[0.04]" />
            <Button
              isIconOnly
              variant="secondary"
              aria-label="Copy invite page link"
              onPress={() => copy_url(cfg.page_url as string)}
            >
              {copied ? <CheckCircle size={16} /> : <Copy size={16} />}
            </Button>
          </div>
        </Field>
      ) : null}

      <Field label="Reward type">
        <Segmented value={cfg.reward_type} options={__reward_options} on_change={change_reward_type} />
      </Field>

      {cfg.reward_type === 'cash' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[128px_minmax(0,1fr)]">
          <Field
            label="Currency"
            hint={currency_locked ? 'locked after distribution' : undefined}
          >
            <Select
              aria-label="Cash currency"
              selectedKey={cfg.cash_currency_code}
              isDisabled={currency_locked}
              onSelectionChange={key => {
                if (!key) return
                patch('cash_currency_code', String(key).toUpperCase())
                set_cash_err({ reward: null, budget: null })
              }}
              className="w-full"
            >
              <Select.Trigger className="w-full justify-between bg-foreground/[0.04] hover:bg-foreground/[0.06]">
                <Select.Value>{({ selectedText }) => selectedText}</Select.Value>
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover className="max-h-64 min-w-64">
                <ListBox>
                  {currency_options.map(option => (
                    <ListBox.Item key={option.code} id={option.code} textValue={option.code}>
                      {option.code} <span className="text-foreground/40">· {option.name}</span> <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
          </Field>
          <Field label="Reward per invite" hint={`in ${cfg.cash_currency_code}`} error={visible_cash_errors.reward}>
            <Input
              type="text"
              inputMode="decimal"
              value={cash_reward}
              aria-invalid={Boolean(visible_cash_errors.reward)}
              onChange={event => {
                set_cash_reward(event.target.value)
                set_cash_touched(true)
                set_cash_err(previous => ({ ...previous, reward: null }))
              }}
              placeholder={cfg.cash_currency_code === 'IDR' ? '10000' : '5.00'}
              className="w-full bg-foreground/[0.04]"
            />
          </Field>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {cfg.reward_type === 'points' ? (
            <Field label="Points per invite">
              <Input
                type="number"
                min={1}
                value={String(cfg.rate_per_invite)}
                onChange={event => patch('rate_per_invite', Number(event.target.value))}
                className="w-full bg-foreground/[0.04]"
              />
            </Field>
          ) : (
            <Field label={cfg.reward_type === 'whitelist_days' ? 'Days per invite' : 'Reward amount'}>
              <Input
                type="number"
                min={1}
                value={String(cfg.reward_amount)}
                onChange={event => patch('reward_amount', Number(event.target.value))}
                className="w-full bg-foreground/[0.04]"
              />
            </Field>
          )}
          <Field label="Per-inviter cap" hint="0 means no cap">
            <Input
              type="number"
              min={0}
              value={String(cfg.per_inviter_cap)}
              onChange={event => patch('per_inviter_cap', Number(event.target.value))}
              className="w-full bg-foreground/[0.04]"
            />
          </Field>
        </div>
      )}

      {cfg.reward_type === 'cash' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Maximum total payout" hint={`in ${cfg.cash_currency_code}`} error={visible_cash_errors.budget}>
            <Input
              type="text"
              inputMode="decimal"
              value={cash_budget}
              aria-invalid={Boolean(visible_cash_errors.budget)}
              onChange={event => {
                set_cash_budget(event.target.value)
                set_cash_touched(true)
                set_cash_err(previous => ({ ...previous, budget: null }))
              }}
              placeholder={cfg.cash_currency_code === 'IDR' ? '1000000' : '500.00'}
              className="w-full bg-foreground/[0.04]"
            />
            {cfg.budget_spent > 0 ? (
              <p className="mt-1 text-[11px] text-foreground/35">
                {invite_currency_minor_to_major(cfg.budget_spent, cfg.cash_currency_code)} {cfg.cash_currency_code} already distributed
              </p>
            ) : null}
          </Field>
          <Field label="Per-inviter cap" hint="0 means no cap">
            <Input
              type="number"
              min={0}
              value={String(cfg.per_inviter_cap)}
              onChange={event => patch('per_inviter_cap', Number(event.target.value))}
              className="w-full bg-foreground/[0.04]"
            />
          </Field>
        </div>
      ) : null}

      <Field label="Qualification">
        <Segmented
          value={cfg.qualify_mode}
          options={cfg.reward_type === 'cash' ? __qualify_options.filter(option => option.key !== 'join') : __qualify_options}
          on_change={value => patch('qualify_mode', value)}
        />
      </Field>

      <Accordion variant="surface" hideSeparator>
        <Accordion.Item id="advanced-settings">
          <Accordion.Heading>
            <Accordion.Trigger className="text-[13px] font-medium text-foreground/65">
              Advanced settings
              <Accordion.Indicator />
            </Accordion.Trigger>
          </Accordion.Heading>
          <Accordion.Panel>
            <Accordion.Body className="space-y-5 pt-1">
              {cfg.reward_type === 'points' ? (
                <>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field label="Redeem points into">
                      <Segmented value={cfg.redeem_reward_type} options={__redeem_options} on_change={value => patch('redeem_reward_type', value)} />
                    </Field>
                    <Field label="Points per unit" hint="cost of one day, key, or role">
                      <Input
                        type="number"
                        min={1}
                        value={String(cfg.points_per_unit)}
                        onChange={event => patch('points_per_unit', Number(event.target.value))}
                        className="w-full bg-foreground/[0.04]"
                      />
                    </Field>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field label="Points budget" hint="0 means unlimited">
                      <Input
                        type="number"
                        min={0}
                        value={String(cfg.budget_cap)}
                        onChange={event => patch('budget_cap', Number(event.target.value))}
                        className="w-full bg-foreground/[0.04]"
                      />
                    </Field>
                    <Field label="Points distributed" hint="read-only">
                      <Input
                        readOnly
                        value={String(cfg.budget_spent)}
                        className="w-full bg-foreground/[0.04] opacity-70"
                      />
                    </Field>
                  </div>
                </>
              ) : null}

              {cfg.reward_type === 'cash' ? (
                <>
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground/80">Allow payout requests</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-foreground/35">
                        Members can request matured balances for manual settlement.
                      </p>
                    </div>
                    <Switch
                      aria-label="Allow payout requests"
                      isSelected={cfg.payout_enabled}
                      onChange={value => patch('payout_enabled', value)}
                      className="shrink-0"
                    >
                      <Switch.Control><Switch.Thumb /></Switch.Control>
                    </Switch>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field label="Maturation period" hint="days before payout">
                      <Input
                        type="number"
                        min={0}
                        value={String(cfg.maturation_days)}
                        onChange={event => patch('maturation_days', Number(event.target.value))}
                        className="w-full bg-foreground/[0.04]"
                      />
                    </Field>
                    <Field label="Minimum payout" hint={`in ${cfg.cash_currency_code}`}>
                      <Input
                        type="text"
                        inputMode="decimal"
                        value={cash_min_payout}
                        onChange={event => set_min_payout(event.target.value)}
                        className="w-full bg-foreground/[0.04]"
                      />
                    </Field>
                  </div>
                </>
              ) : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Minimum invitee account age" hint="days">
                  <Input
                    type="number"
                    min={0}
                    value={String(cfg.min_invitee_account_age_days)}
                    onChange={event => patch('min_invitee_account_age_days', Number(event.target.value))}
                    className="w-full bg-foreground/[0.04]"
                  />
                </Field>
                {(cfg.reward_type === 'discord_role' || (cfg.reward_type === 'points' && cfg.redeem_reward_type === 'discord_role')) ? (
                  <Field label="Reward role ID">
                    <Input
                      value={cfg.reward_role_id ?? ''}
                      onChange={event => patch('reward_role_id', event.target.value)}
                      placeholder="Discord role ID"
                      className="w-full bg-foreground/[0.04]"
                    />
                  </Field>
                ) : null}
              </div>

              <Field label="Rules and requirements" hint="shown on the invite page">
                <TextArea
                  value={cfg.rules_text ?? ''}
                  onChange={event => patch('rules_text', event.target.value)}
                  rows={4}
                  placeholder="Explain your invite rules to members…"
                  className="w-full resize-none bg-foreground/[0.04]"
                />
              </Field>
            </Accordion.Body>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>

      <div className="flex justify-end pt-1">
        <Button
          variant="primary"
          isDisabled={saving || (cfg.enabled && !panel_ready)}
          onPress={save}
        >
          {saving ? 'Saving…' : 'Save invite rewards'}
        </Button>
      </div>
    </div>
  )

  return bare ? content : <Card>{content}</Card>

}
