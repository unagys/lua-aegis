'use client'

// - inert visual repro of the Invite Rewards config modal (app/(dashboard)/rewards/elements/*) for the - \\
// -  marketing Invite section. the real modal fetches and saves, so it can't run here; this rebuilds the - \\
// -  dialog box with fixed state, held on ONE tab. it is a still preview — no timers, no height tween.   - \\
// -  dark-locked, reusing the real HeroUI primitives with uncontrolled defaults; the composite's `inert` - \\
// -  kills input.                                                                                        - \\
import { Input }                from '@hui-component/input'
import { Select, ListBox }      from '@hui-component/select'
import { Switch }               from '@hui-component/switch'
import { Button }               from '@hui-component/button'
import { cn }                   from '@/lib/utils'
import { Gift, ShieldWarning,
         UsersGroupRounded }    from '@solar-icons/react'

// - underline tab bar. both tabs render in the bar; only one is active. - \\
const __tab_labels = ['Overview', 'Settings'] as const
type tab_label = typeof __tab_labels[number]

// - the tab the preview is frozen on. Settings is the one that shows the reward type, the rate per - \\
// -  invite and the budget cap — the whole pitch in one still frame.                                - \\
const __tab: tab_label = 'Settings'

// - the five reward types the programme can pay out, matching the real config's options. - \\
const __reward_types = [
  { id: 'whitelist_days', label: 'Whitelist days' },
  { id: 'free_key',       label: 'Free key'       },
  { id: 'discord_role',   label: 'Discord role'   },
  { id: 'points',         label: 'Points'         },
  { id: 'cash',           label: 'Cash'           },
]

// - overview counters. rendered as a flat row, NOT as individual cards — the rewards surfaces use a - \\
// -  borderless stat row, matching the manage-users overview.                                        - \\
const __stats = [
  { value: '318',      label: 'Qualified invites' },
  { value: '24',       label: 'Pending'           },
  { value: '2,226 days', label: 'Paid out'        },
]

// - the two fraud guards shown under the overview list. - \\
const __guards = [
  { icon: ShieldWarning,      label: 'Reject VPN / proxy signups', desc: 'Invites from masked traffic never qualify.', on: true },
  { icon: UsersGroupRounded,  label: 'One reward per person',      desc: 'Alt accounts and self-invites are dropped.',  on: true },
]

/**
 * @description a labelled field cell — label with an optional inline hint, plus its control.
 * @param {{ label: string; hint?: string; children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {

  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-foreground/50">
        {label}
        {hint && <span className="font-normal text-foreground/30"> {hint}</span>}
      </p>
      {children}
    </div>
  )

}

/**
 * @description read-only Switch styled like the real modal's toggles.
 * @param {{ on: boolean }} props
 * @returns {JSX.Element}
 */
function GateSwitch({ on }: { on: boolean }) {

  return (
    <Switch defaultSelected={on} className="shrink-0 overflow-visible">
      <Switch.Control className="!overflow-visible"><Switch.Thumb /></Switch.Control>
    </Switch>
  )

}

/**
 * @description OVERVIEW tab — the programme's live counters as a flat stat row, then the fraud guards.
 * @returns {JSX.Element}
 */
function OverviewBody() {

  return (
    <div className="space-y-4">

      <div className="flex items-start gap-8">
        {__stats.map(({ value, label }) => (
          <div key={label}>
            <p className="text-[22px] font-medium leading-none text-foreground/90">{value}</p>
            <p className="mt-0.5 text-[11px] text-foreground/40">{label}</p>
          </div>
        ))}
      </div>

      <div className="divide-y divide-separator overflow-hidden rounded-2xl border border-separator bg-default/30">
        {__guards.map(({ icon: Icon, label, desc, on }) => (
          <div key={label} className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <Icon size={15} color="currentColor" weight="Bold" className="shrink-0 text-foreground/45" />
              <div className="min-w-0">
                <p className="text-[13px] text-foreground/85">{label}</p>
                <p className="truncate text-[11px] text-foreground/40">{desc}</p>
              </div>
            </div>
            <GateSwitch on={on} />
          </div>
        ))}
      </div>

    </div>
  )

}

/**
 * @description SETTINGS tab — what a qualified invite pays: reward type, rate per invite, budget cap,
 *   and the qualification delay.
 * @returns {JSX.Element}
 */
function SettingsBody() {

  return (
    <div className="space-y-4">

      <Field label="Reward type" hint="what a qualified invite pays">
        <Select
          aria-label       ="Reward type"
          placeholder      ="Select a reward…"
          selectedKey      ={__reward_types[0].id}
          onSelectionChange={() => {}}
          className        ="w-full"
        >
          <Select.Trigger className="w-full justify-between bg-foreground/[0.04] hover:bg-foreground/[0.06]">
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover className="min-w-64 max-h-64">
            <ListBox>
              {__reward_types.map(r => (
                <ListBox.Item key={r.id} id={r.id} textValue={r.label}>
                  {r.label} <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
      </Field>

      <div className="grid grid-cols-2 gap-3">

        <Field label="Rate" hint="per qualified invite">
          <Input aria-label="Rate per invite" defaultValue="7" readOnly className="w-full bg-foreground/[0.04]" />
        </Field>

        <Field label="Budget cap" hint="blank = unlimited">
          <Input aria-label="Budget cap" defaultValue="5000" readOnly className="w-full bg-foreground/[0.04]" />
        </Field>

        <Field label="Qualifies after" hint="hours">
          <Input aria-label="Qualifies after" defaultValue="24" readOnly className="w-full bg-foreground/[0.04]" />
        </Field>

        <Field label="Max per inviter" hint="0 = no cap">
          <Input aria-label="Max per inviter" defaultValue="0" readOnly className="w-full bg-foreground/[0.04]" />
        </Field>

      </div>

      <div className="overflow-hidden rounded-2xl border border-separator bg-default/30">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Gift size={15} color="currentColor" weight="Bold" className="shrink-0 text-foreground/45" />
            <div className="min-w-0">
              <p className="text-[13px] text-foreground/85">Show the leaderboard</p>
              <p className="truncate text-[11px] text-foreground/40">Ranks your top inviters on the public invite page.</p>
            </div>
          </div>
          <GateSwitch on />
        </div>
      </div>

    </div>
  )

}

/**
 * @description inert reproduction of the Invite Rewards config modal, dark-locked, for the marketing
 *   composite. held on the single tab in `__tab` — no timers, no height tween, nothing that moves.
 * @returns {JSX.Element}
 */
export function InvitePreviewModal() {

  const tab: tab_label = __tab

  return (
    <div className="dark liquid-glass-border relative flex w-[560px] flex-col overflow-hidden rounded-[28px] bg-surface text-foreground shadow-[0_40px_120px_-30px_rgba(0,0,0,0.85)]">

      {/* close button — frosted, top-right (matches the real modal) */}
      <Button
        isIconOnly
        variant   ="ghost"
        size      ="sm"
        aria-label="Close"
        className ="liquid-glass-border absolute right-3 top-3 z-20 bg-default/40 backdrop-blur-md"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <path d="M6 6L18 18M18 6L6 18" />
        </svg>
      </Button>

      {/* HEADER */}
      <div className="px-5 pb-3 pt-5">
        <p className="truncate pr-10 text-[17px] font-normal leading-tight text-foreground/95" style={{ letterSpacing: '-0.2px' }}>
          Invite Rewards — Atomic Hub
        </p>
        <p className="mt-0.5 text-[12px] text-foreground/40">Set what a qualified invite pays and how far the budget goes</p>
      </div>

      {/* TAB BAR — active tab tracks the cycle */}
      <div className="relative">
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-separator" />
        <div className="flex gap-0.5 px-4">
          {__tab_labels.map(label => {
            const active = label === tab
            return (
              <span
                key      ={label}
                className={cn(
                  'relative flex shrink-0 items-center gap-1.5 whitespace-nowrap px-4 py-2.5 text-[13px] transition-colors',
                  'after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px] after:transition-colors',
                  active ? 'text-foreground/80 after:bg-foreground/60' : 'text-foreground/35 after:bg-transparent',
                )}
              >
                {label}
              </span>
            )
          })}
        </div>
      </div>

      {/* BODY — fixed to the frozen tab */}
      <div className="min-h-0">
        <div className="px-5 py-4">
          {tab === 'Overview' && <OverviewBody />}
          {tab === 'Settings' && <SettingsBody />}
        </div>
      </div>

      {/* FOOTER */}
      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-separator px-5 py-3">
        <Button variant="secondary" size="sm">Cancel</Button>
        <Button variant="primary" size="sm">Save Changes</Button>
      </div>

    </div>
  )

}
