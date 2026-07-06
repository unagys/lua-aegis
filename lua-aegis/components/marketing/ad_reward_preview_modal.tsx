'use client'

// - inert visual repro of the Edit Reward modal (app/(dashboard)/rewards/elements/edit_reward_modal.tsx) - \\
// -  for the marketing Ad Reward section. the real modal portals + fetches + saves, so it can't run here; - \\
// -  this rebuilds the dialog box with fixed state and AUTO-CYCLES its tabs Basic → Access → Behavior →   - \\
// -  Filters (height animates on each switch, exactly like the real AnimatedTabContent). dark-locked,     - \\
// -  reusing the real HeroUI primitives with uncontrolled defaults; the composite's `inert` kills input.  - \\
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Input }  from '@hui-component/input'
import { Switch } from '@hui-component/switch'
import { Button } from '@hui-component/button'
import { cn }     from '@/lib/utils'
import { public_asset_url } from '@/lib/public_asset_url'
import { AltArrowDown,
         Calendar,
         CheckCircle,
         ClockCircle,
         CloseCircle,
         Earth,
         EyeClosed,
         FolderOpen,
         Hourglass,
         Key,
         LinkRound,
         PenNewSquare,
         RefreshCircle,
         ShieldCheck,
         ShieldWarning,
         Tag,
         TrashBinTrash,
         UserRounded,
         UsersGroupRounded } from '@solar-icons/react'

// - underline tab bar — the modal cycles through these in order. - \\
const __tab_labels = ['Basic', 'Access', 'Behavior', 'Filters'] as const
type tab_label = typeof __tab_labels[number]

// - dwell on each tab before the next one becomes active. - \\
const __tab_dwell_ms = 2400

// - the two Access-tab gate requirement rows (mirror __gate_requirements in the real modal). - \\
const __gate_requirements = [
  { icon: UsersGroupRounded, label: 'Must join your server',     desc: 'Visitors must be a member of your server.', on: true  },
  { icon: Tag,               label: 'Must wear your server tag', desc: "Stronger — wearing a tag means they've joined.", on: false },
]

// - the six Behavior-tab toggles (mirror __toggles in the real modal). - \\
const __behavior_toggles = [
  { icon: RefreshCircle, label: 'Allow extending',   desc: 'Visitors can add more time to an existing key by watching ads again.',                  on: true,  danger: false },
  { icon: TrashBinTrash, label: 'Allow forgetting',  desc: 'Visitors can unlink their browser. Can be abused, not recommended.',                     on: false, danger: true  },
  { icon: ShieldWarning, label: 'Block VPNs',        desc: 'Blocks VPN, proxy, and datacenter traffic.',                                             on: true,  danger: false },
  { icon: EyeClosed,     label: 'Block incognito',   desc: 'Blocks private / incognito browsing sessions.',                                          on: true,  danger: false },
  { icon: CloseCircle,   label: 'Block ad blockers', desc: 'Blocks visitors with an ad blocker on. Strict — can also catch some privacy browsers.', on: false, danger: true  },
  { icon: ShieldCheck,   label: 'Fingerprinting',    desc: 'Identifies returning visitors even after they clear cookies.',                           on: true,  danger: false },
]

/**
 * @description a single Access-tab numeric field (label + icon + optional inline hint + input).
 * @param {{ icon: typeof Key; label: string; hint?: string; value: string }} props
 * @returns {JSX.Element}
 */
function Field({ icon: Icon, label, hint, value }: { icon: typeof Key; label: string; hint?: string; value: string }) {

  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
        <Icon size={11} color="currentColor" weight="Bold" />
        {label}
        {hint && <span className="ml-auto text-[10px] normal-case text-foreground/25">{hint}</span>}
      </label>
      <Input aria-label={label} defaultValue={value} readOnly className="bg-foreground/[0.06]" />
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
 * @description a static repro of the real modal's settings dropdown button (label + chevron).
 * @param {{ label: string }} props
 * @returns {JSX.Element}
 */
function FakeDropdown({ label }: { label: string }) {

  return (
    <Button variant="secondary" size="sm" className="w-44 shrink-0 justify-between bg-foreground/[0.06]">
      <span className="truncate text-foreground/70">{label}</span>
      <AltArrowDown size={13} className="shrink-0 opacity-40" />
    </Button>
  )

}

/**
 * @description a settings row — icon + label + sub-line, with a trailing control (switch or dropdown).
 * @param {{ icon: typeof Key; label: string; desc: string; danger?: boolean; trailing: React.ReactNode }} props
 * @returns {JSX.Element}
 */
function SettingRow({ icon: Icon, label, desc, danger, trailing }: { icon: typeof Key; label: string; desc: string; danger?: boolean; trailing: React.ReactNode }) {

  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <Icon size={15} color="currentColor" weight="Bold" className={cn('shrink-0', danger ? 'text-danger/70' : 'text-foreground/45')} />
        <div className="min-w-0">
          <p className="text-[13px] text-foreground/85">{label}</p>
          <p className="truncate text-[11px] text-foreground/40">{desc}</p>
        </div>
      </div>
      {trailing}
    </div>
  )

}

/**
 * @description BASIC tab — reward name + target project (mirrors the real modal's Basic body).
 * @returns {JSX.Element}
 */
function BasicBody() {

  return (
    <div className="space-y-4">

      <div className="flex flex-col gap-1.5">
        <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
          <PenNewSquare size={11} color="currentColor" weight="Bold" />
          Reward name
        </label>
        <Input aria-label="Reward name" defaultValue="Access to Free" readOnly className="bg-foreground/[0.06]" />
        <p className="px-1 text-[11px] text-foreground/35">Shown on every checkpoint page.</p>
      </div>

      <div className="overflow-hidden rounded-2xl border border-separator bg-default/30">
        <SettingRow icon={FolderOpen} label="Target project" desc="Atomic Hub" trailing={<FakeDropdown label="Atomic Hub" />} />
      </div>

    </div>
  )

}

/**
 * @description ACCESS tab — duration / cooldown / max keys / max hours grid + Discord gate + invite.
 * @returns {JSX.Element}
 */
function AccessBody() {

  return (
    <div className="space-y-4">

      {/* 2×2 grid */}
      <div className="grid grid-cols-2 gap-3">
        <Field icon={ClockCircle} label="Key duration (hours)" hint="6 hr. 0 min." value="6" />
        <Field icon={Key}         label="Max keys per visitor (lifetime)"            value="100" />
        <Field icon={Hourglass}   label="Cooldown (hours)" hint="1 hr. 0 min."       value="1" />
        <Field icon={Calendar}    label="Max hours"                                  value="0" />
      </div>

      {/* DISCORD GATE — armed */}
      <div className="overflow-hidden rounded-2xl border border-separator bg-default/30">

        {/* master */}
        <SettingRow icon={UserRounded} label="Require Discord to claim" desc="Visitors sign in with Discord before they can claim." trailing={<GateSwitch on />} />

        {/* scope */}
        <div className="border-t border-separator px-4 py-3">
          <div className="space-y-3">

            {/* requirement toggles */}
            <div className="divide-y divide-separator overflow-hidden rounded-xl border border-separator bg-default/30">
              {__gate_requirements.map(({ icon: Icon, label, desc, on }) => (
                <div key={label} className="flex items-center gap-3 px-3.5 py-2.5">
                  <Icon size={15} color="currentColor" weight="Bold" className="shrink-0 text-foreground/45" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] text-foreground/85">{label}</p>
                    <p className="truncate text-[11px] text-foreground/40">{desc}</p>
                  </div>
                  <GateSwitch on={on} />
                </div>
              ))}
            </div>

            {/* connected server block */}
            <div className="space-y-2.5 pt-0.5">

              {/* identity row */}
              <div className="flex items-center gap-2.5 rounded-xl border border-separator bg-foreground/[0.04] px-3 py-2.5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={public_asset_url('/assets/synccodeuploadedcontent/imgb.png')} alt="" className="h-8 w-8 shrink-0 rounded-lg object-cover" aria-hidden />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="truncate text-[13px] leading-tight text-foreground/85">Atomic Hub</p>
                  <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400/85">
                    <ShieldCheck size={10} color="currentColor" weight="Bold" /> Verified at claim
                  </span>
                </div>
                <Button variant="secondary" size="sm" className="shrink-0 gap-1.5 bg-foreground/[0.06] px-3">
                  <span className="text-[12px] text-foreground/70">Change</span>
                  <AltArrowDown size={13} className="opacity-40" />
                </Button>
              </div>

              {/* invite + valid check — fullWidth so it stretches to the right like the real modal */}
              <div>
                <p className="mb-1.5 px-0.5 text-[11px] text-foreground/50">Invite link</p>
                <div className="relative">
                  <Input aria-label="Discord invite link" defaultValue="https://discord.gg/qeMAFDWrn6" readOnly fullWidth className="bg-foreground/[0.06] pr-9" />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2">
                    <CheckCircle size={16} color="currentColor" weight="Bold" className="text-emerald-400/90" />
                  </span>
                </div>
              </div>

              {/* effect line */}
              <p className="px-0.5 text-[11px] leading-relaxed text-foreground/45">
                Claimers must be in <span className="text-foreground/70">Atomic Hub</span> — we verify membership when they claim.
              </p>

            </div>
          </div>
        </div>
      </div>

    </div>
  )

}

/**
 * @description BEHAVIOR tab — the six action-row toggles (mirrors the real modal's Behavior body).
 * @returns {JSX.Element}
 */
function BehaviorBody() {

  return (
    <div className="divide-y divide-separator overflow-hidden rounded-2xl border border-separator bg-default/30">
      {__behavior_toggles.map(({ icon, label, desc, on, danger }) => (
        <SettingRow key={label} icon={icon} label={label} desc={desc} danger={danger} trailing={<GateSwitch on={on} />} />
      ))}
    </div>
  )

}

/**
 * @description FILTERS tab — blocked browsers + blocked countries (mirrors the real modal's Filters body).
 * @returns {JSX.Element}
 */
function FiltersBody() {

  return (
    <div className="space-y-3">

      <div className="overflow-hidden rounded-2xl border border-separator bg-default/30">
        <SettingRow icon={LinkRound} label="Blocked browsers" desc="Opera, Brave" trailing={<FakeDropdown label="2 selected" />} />
      </div>

      <div className="overflow-hidden rounded-2xl border border-separator bg-default/30">
        <SettingRow icon={Earth} label="Blocked countries" desc="🇮🇳 IN · 🇻🇳 VN" trailing={<FakeDropdown label="2 selected" />} />
      </div>

      <p className="px-1 text-[11px] leading-relaxed text-foreground/40">
        Visitors using the selected browsers or coming from the selected countries are blocked from claiming.
      </p>

    </div>
  )

}

/**
 * @description height-animating tab body — measures the active tab and tweens the container height on a
 *   tab change, exactly like the real modal's AnimatedTabContent. content swaps instantly (no cross-fade).
 * @param {{ tab_key: string; children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
function AnimatedTabBody({ tab_key, children }: { tab_key: string; children: React.ReactNode }) {

  const inner_ref                            = useRef<HTMLDivElement>(null)
  const previous_tab_ref                     = useRef(tab_key)
  const [height, set_height]                 = useState<number | null>(null)
  const [animate_height, set_animate_height] = useState(false)

  useLayoutEffect(() => {

    if (previous_tab_ref.current === tab_key) return
    previous_tab_ref.current = tab_key
    set_animate_height(true)
    const t = window.setTimeout(() => set_animate_height(false), 260)
    return () => window.clearTimeout(t)

  }, [tab_key])

  useEffect(() => {

    const el = inner_ref.current
    if (!el) return
    const ro = new ResizeObserver(entries => {
      const h = entries[0]?.contentRect.height
      if (h != null) set_height(h)
    })
    ro.observe(el)
    return () => ro.disconnect()

  }, [])

  return (
    <div
      className="min-h-0 overflow-hidden"
      style    ={{
        height    : height !== null ? `${height}px` : 'auto',
        transition: animate_height ? 'height 240ms cubic-bezier(0.2, 0, 0, 1)' : 'none',
      }}
    >
      <div ref={inner_ref}>{children}</div>
    </div>
  )

}

/**
 * @description inert reproduction of the Edit Reward modal, dark-locked, for the marketing composite.
 *   auto-cycles its tabs Basic → Access → Behavior → Filters; the active underline + body track the cycle.
 * @returns {JSX.Element}
 */
export function AdRewardPreviewModal() {

  const [__i, __set_i] = useState(0)

  // - advance the active tab on an interval; the body height tweens between them. - \\
  useEffect(() => {

    const id = setInterval(() => __set_i(p => (p + 1) % __tab_labels.length), __tab_dwell_ms)
    return () => clearInterval(id)

  }, [])

  const tab: tab_label = __tab_labels[__i]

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
          Edit Reward — Free Access
        </p>
        <p className="mt-0.5 text-[12px] text-foreground/40">Edit access rules and visitor filters</p>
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

      {/* BODY — height animates on tab change */}
      <AnimatedTabBody tab_key={tab}>
        <div className="px-5 py-4">
          {tab === 'Basic'    && <BasicBody />}
          {tab === 'Access'   && <AccessBody />}
          {tab === 'Behavior' && <BehaviorBody />}
          {tab === 'Filters'  && <FiltersBody />}
        </div>
      </AnimatedTabBody>

      {/* FOOTER */}
      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-separator px-5 py-3">
        <Button variant="secondary" size="sm">Cancel</Button>
        <Button variant="primary" size="sm">Save Changes</Button>
      </div>

    </div>
  )

}
