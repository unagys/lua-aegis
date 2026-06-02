'use client'

// - edit reward modal. shell mirrors manage_users_modal.tsx: HuiModal + custom header +     - \\
// - underline tabs + AnimatedTabContent + fixed footer. settings rows use the rounded        - \\
// - action-row pattern.                                                                       - \\
import { useEffect, useRef, useState,
         type ReactNode }                 from 'react'
import { AnimatePresence, motion }         from 'motion/react'
import { Modal as HuiModal,
         useOverlayState }                from '@hui-component/modal'
import { Button }                         from '@hui-component/button'
import { Input }                          from '@hui-component/input'
import { Switch }                         from '@hui-component/switch'
import { Dropdown, Label }                from '@hui-component/dropdown'
import { toast }                          from '@hui-component/toast'
import { Xmark }                          from '@gravity-ui/icons'
import { AltArrowDown,
         Calendar,
         ClockCircle,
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
         TrashBinTrash,
         UserRounded }                    from '@solar-icons/react'
import { cn,
         csrf_fetch }                     from '@/lib/utils'
import type { reward_settings }           from '@/models'

// !!! TYPES !!! \\

export interface edit_reward_modal_reward {
  id            : string
  name          : string
  link          : string
  settings      : reward_settings
  target_project: { uuid: string; name: string } | null
}

export interface edit_reward_modal_props {
  state    : ReturnType<typeof useOverlayState>
  reward   : edit_reward_modal_reward | null
  projects : { uuid: string; name: string }[]
  owner_id : string | undefined
  on_saved : () => void | Promise<void>
}

type edit_tab = 'basic' | 'access' | 'behavior' | 'filters'

interface discord_guild_option {
  guild_id      : string
  guild_name    : string
  guild_icon_url: string | null
  status        : 'bound' | 'conflict'
}

// !!! OPTIONS — local to the modal !!! \\

const __browser_options = [
  { id: 'Chrome',  name: 'Chrome'  },
  { id: 'Firefox', name: 'Firefox' },
  { id: 'Safari',  name: 'Safari'  },
  { id: 'Edge',    name: 'Edge'    },
  { id: 'Opera',   name: 'Opera'   },
  { id: 'Brave',   name: 'Brave'   },
  { id: 'Vivaldi', name: 'Vivaldi' },
  { id: 'Arc',     name: 'Arc'     },
] as const

const __country_options = [
  { code: 'AR', name: 'Argentina',     flag: '🇦🇷' },
  { code: 'AU', name: 'Australia',     flag: '🇦🇺' },
  { code: 'AT', name: 'Austria',       flag: '🇦🇹' },
  { code: 'BE', name: 'Belgium',       flag: '🇧🇪' },
  { code: 'BR', name: 'Brazil',        flag: '🇧🇷' },
  { code: 'CA', name: 'Canada',        flag: '🇨🇦' },
  { code: 'CL', name: 'Chile',         flag: '🇨🇱' },
  { code: 'CN', name: 'China',         flag: '🇨🇳' },
  { code: 'CO', name: 'Colombia',      flag: '🇨🇴' },
  { code: 'CZ', name: 'Czech Republic',flag: '🇨🇿' },
  { code: 'DK', name: 'Denmark',       flag: '🇩🇰' },
  { code: 'EG', name: 'Egypt',         flag: '🇪🇬' },
  { code: 'FI', name: 'Finland',       flag: '🇫🇮' },
  { code: 'FR', name: 'France',        flag: '🇫🇷' },
  { code: 'DE', name: 'Germany',       flag: '🇩🇪' },
  { code: 'GH', name: 'Ghana',         flag: '🇬🇭' },
  { code: 'GR', name: 'Greece',        flag: '🇬🇷' },
  { code: 'HK', name: 'Hong Kong',     flag: '🇭🇰' },
  { code: 'HU', name: 'Hungary',       flag: '🇭🇺' },
  { code: 'IN', name: 'India',         flag: '🇮🇳' },
  { code: 'ID', name: 'Indonesia',     flag: '🇮🇩' },
  { code: 'IE', name: 'Ireland',       flag: '🇮🇪' },
  { code: 'IL', name: 'Israel',        flag: '🇮🇱' },
  { code: 'IT', name: 'Italy',         flag: '🇮🇹' },
  { code: 'JP', name: 'Japan',         flag: '🇯🇵' },
  { code: 'KE', name: 'Kenya',         flag: '🇰🇪' },
  { code: 'MY', name: 'Malaysia',      flag: '🇲🇾' },
  { code: 'MX', name: 'Mexico',        flag: '🇲🇽' },
  { code: 'NL', name: 'Netherlands',   flag: '🇳🇱' },
  { code: 'NZ', name: 'New Zealand',   flag: '🇳🇿' },
  { code: 'NG', name: 'Nigeria',       flag: '🇳🇬' },
  { code: 'NO', name: 'Norway',        flag: '🇳🇴' },
  { code: 'PK', name: 'Pakistan',      flag: '🇵🇰' },
  { code: 'PH', name: 'Philippines',   flag: '🇵🇭' },
  { code: 'PL', name: 'Poland',        flag: '🇵🇱' },
  { code: 'PT', name: 'Portugal',      flag: '🇵🇹' },
  { code: 'RO', name: 'Romania',       flag: '🇷🇴' },
  { code: 'RU', name: 'Russia',        flag: '🇷🇺' },
  { code: 'SA', name: 'Saudi Arabia',  flag: '🇸🇦' },
  { code: 'SG', name: 'Singapore',     flag: '🇸🇬' },
  { code: 'ZA', name: 'South Africa',  flag: '🇿🇦' },
  { code: 'KR', name: 'South Korea',   flag: '🇰🇷' },
  { code: 'ES', name: 'Spain',         flag: '🇪🇸' },
  { code: 'SE', name: 'Sweden',        flag: '🇸🇪' },
  { code: 'CH', name: 'Switzerland',   flag: '🇨🇭' },
  { code: 'TW', name: 'Taiwan',        flag: '🇹🇼' },
  { code: 'TH', name: 'Thailand',      flag: '🇹🇭' },
  { code: 'TR', name: 'Turkey',        flag: '🇹🇷' },
  { code: 'UA', name: 'Ukraine',       flag: '🇺🇦' },
  { code: 'AE', name: 'United Arab Emirates', flag: '🇦🇪' },
  { code: 'GB', name: 'United Kingdom',flag: '🇬🇧' },
  { code: 'US', name: 'United States', flag: '🇺🇸' },
  { code: 'VN', name: 'Vietnam',       flag: '🇻🇳' },
] as const

const __default_settings: reward_settings = {
  reward_duration       : 21600,
  allow_extend          : true,
  max_keys              : 100,
  max_hours             : 0,
  allow_forget          : true,
  block_vpn             : true,
  block_incognito       : true,
  require_dc_oauth2     : false,
  require_discord_server: false,
  discord_server_id     : null,
  discord_server_invite : null,
  fingerprinting        : false,
  blocked_browsers      : [],
  blocked_countries     : [],
  cooldown              : 3600,
}

const __discord_expand_transition   = { type: 'spring' as const, stiffness: 680, damping: 46, mass: 0.42 }
const __discord_collapse_transition = { type: 'tween' as const, duration: 0.01, ease: 'linear' as const }

// !!! HELPERS !!! \\

/**
 * @description formats seconds to a short human-readable duration string. mirrors fmt_time
 *   in rewards/page.tsx so the inline preview reads identical to the table.
 * @param {number} s - seconds
 * @returns {string}
 */
function fmt_time(s: number): string {

  if (s < 60)   return `${s} sec.`
  if (s < 3600) return `${Math.floor(s / 60)} min. ${s % 60} sec.`
  return `${Math.floor(s / 3600)} hr. ${Math.floor((s % 3600) / 60)} min.`

}

// !!! ANIMATED TAB CONTENT !!! \\

/**
 * @description wraps tab content with a height transition driven by ResizeObserver, so
 *   switching tabs animates the modal height instead of snapping. body scrolls inside max-h
 *   so the fixed footer stays put. same helper as manage_users_modal.tsx + UserDetailModal.
 * @param {{ children: ReactNode; tab_key: string }} props - tab_key kept for memoisation hints; unused here
 * @returns {JSX.Element}
 */
function AnimatedTabContent({ children }: { children: ReactNode; tab_key: string }) {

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

  return (
    <div
      className="overflow-hidden min-h-0"
      style    ={{
        height    : height !== null ? `${height}px` : 'auto',
        maxHeight : 'min(440px, calc(100dvh - 300px))',
        transition: 'height 280ms cubic-bezier(0.4, 0, 0.2, 1)',
      }}
    >
      <div
        ref      ={inner_ref}
        className="overflow-y-auto"
        style    ={{ maxHeight: 'min(440px, calc(100dvh - 300px))' }}
      >
        {children}
      </div>
    </div>
  )

}

// !!! EDIT REWARD MODAL !!! \\

/**
 * @description per-reward edit modal. form state is rebuilt from `reward` on every open, so
 *   reopening on a different reward starts from clean values rather than stale ones. parent
 *   passes overlay state, target reward, project list; on Save the modal PUTs to
 *   /api/v3/rewards/<owner>/<reward>, calls on_saved, then closes.
 * @param {edit_reward_modal_props} props
 * @returns {JSX.Element}
 */
export function EditRewardModal({ state, reward, projects, owner_id, on_saved }: edit_reward_modal_props) {

  const [tab, set_tab] = useState<edit_tab>('basic')

  // - form state (mirrors columns on the reward row) - \\
  const [name,        set_name]        = useState('')
  const [target_proj, set_target_proj] = useState<string | null>(null)
  const [settings,    set_settings]    = useState<reward_settings>(__default_settings)
  const discord_gate_ref               = useRef<HTMLDivElement>(null)
  // - "string" mirrors for the hour-denominated numeric inputs so partial typing ("0.0") - \\
  // - doesn't snap on every keystroke. the canonical value lives in settings.*.            - \\
  const [dur_str,  set_dur_str]  = useState('6')
  const [cool_str, set_cool_str] = useState('1')
  const [mh_str,   set_mh_str]   = useState('0')

  const [saving,         set_saving]         = useState(false)
  const [discord_guilds, set_discord_guilds] = useState<discord_guild_option[]>([])
  const [guilds_loading, set_guilds_loading] = useState(false)
  const [guilds_error,   set_guilds_error]   = useState<string | null>(null)

  const reveal_discord_gate = () => {

    window.setTimeout(() => {
      discord_gate_ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }, 0)

  }

  const open_discord_integrations = () => {

    window.location.href = '/integrations/discord'

  }

  // - reset on every open + when the target reward changes - \\
  useEffect(() => {

    if (!state.isOpen || !reward) return
    set_tab('basic')
    set_name(reward.name)
    set_target_proj(reward.target_project?.uuid ?? null)
    const next_settings = {
      ...__default_settings,
      ...reward.settings,
      require_dc_oauth2: reward.settings.require_dc_oauth2 || reward.settings.require_discord_server,
    }
    set_settings(next_settings)
    set_dur_str (String(+(next_settings.reward_duration / 3600).toFixed(4)))
    set_cool_str(String(+(next_settings.cooldown        / 3600).toFixed(4)))
    set_mh_str  (String(next_settings.max_hours))

  }, [state.isOpen, reward])

  useEffect(() => {

    if (!state.isOpen) return
    let cancelled = false
    set_guilds_loading(true)
    set_guilds_error(null)

    ;(async () => {
      try {
        const res = await fetch('/api/v3/integrations/discord/bots', {
          method     : 'GET',
          credentials: 'include',
          cache      : 'no-store',
        })
        const json = await res.json() as {
          success: boolean
          data?: { guilds?: discord_guild_option[]; regrant_required?: boolean }
          error?: string
        }
        if (cancelled) return
        if (!res.ok || !json.success) {
          set_guilds_error(json.error ?? 'Connected server list unavailable')
          set_discord_guilds([])
          return
        }
        if (json.data?.regrant_required) {
          set_guilds_error('Sign in again from Discord integrations to load connected servers')
          set_discord_guilds([])
          return
        }
        set_discord_guilds((json.data?.guilds ?? []).filter(g => g.status === 'bound'))
      } catch {
        if (!cancelled) {
          set_guilds_error('Connected server list unavailable')
          set_discord_guilds([])
        }
      } finally {
        if (!cancelled) set_guilds_loading(false)
      }
    })()

    return () => { cancelled = true }

  }, [state.isOpen])

  // - save: PUT then call parent refetch and close - \\
  const handle_save = async () => {

    if (!owner_id || !reward) return
    const next_settings: reward_settings = {
      ...settings,
      discord_server_id     : settings.discord_server_id?.trim()     || null,
      discord_server_invite : settings.discord_server_invite?.trim() || null,
      require_discord_server: settings.require_dc_oauth2 ? settings.require_discord_server : false,
    }
    if (next_settings.require_discord_server && (!next_settings.discord_server_id || !next_settings.discord_server_invite)) {
      toast.danger('Discord server ID and invite link are required')
      return
    }
    set_saving(true)
    try {
      const body: Record<string, unknown> = {
        name    : name.trim() || reward.name,
        settings: next_settings,
      }
      if (target_proj) body.target_project = { uuid: target_proj }

      const res  = await csrf_fetch(`/api/v3/rewards/${owner_id}/${reward.id}`, {
        method : 'PUT',
        headers: { 'content-type': 'application/json' },
        body   : JSON.stringify(body),
      })
      let json: { success?: boolean; error?: string; code?: string } | null = null
      try { json = await res.json() }
      catch {
        toast.danger('Save failed')
        return
      }
      if (!json?.success) {
        if (json?.code === 'DISCORD_SERVER_NOT_CONNECTED') {
          set_guilds_error('Connect this server in Discord Bot integrations first')
        }
        toast.danger(json?.error ?? 'Save failed')
        return
      }
      toast.success('Reward updated')
      state.close()
      await on_saved()
    } catch {
      toast.danger('Network error')
    } finally {
      set_saving(false)
    }

  }

  // - underline tab bar - \\
  const __tabs: { id: edit_tab; label: string }[] = [
    { id: 'basic',    label: 'Basic'    },
    { id: 'access',   label: 'Access'   },
    { id: 'behavior', label: 'Behavior' },
    { id: 'filters',  label: 'Filters'  },
  ]

  // - behavior toggles config (rendered as identical rows so it's a single map) - \\
  const __toggles: {
    key  : keyof Pick<reward_settings, 'allow_extend' | 'allow_forget' | 'block_vpn' | 'block_incognito' | 'fingerprinting'>
    icon : typeof RefreshCircle
    label: string
    desc : string
    danger?: boolean
  }[] = [
    { key: 'allow_extend',      icon: RefreshCircle,    label: 'Allow extending',       desc: 'Visitors can add more time to an existing key by watching ads again.' },
    { key: 'allow_forget',      icon: TrashBinTrash,    label: 'Allow forgetting',      desc: 'Visitors can unlink their browser. Can be abused, not recommended.', danger: true },
    { key: 'block_vpn',         icon: ShieldWarning,    label: 'Block VPNs',            desc: 'Blocks VPN, proxy, and datacenter traffic.' },
    { key: 'block_incognito',   icon: EyeClosed,        label: 'Block incognito',       desc: 'Blocks private / incognito browsing sessions.' },
    { key: 'fingerprinting',    icon: ShieldCheck,      label: 'Fingerprinting',        desc: 'Identifies returning visitors even after they clear cookies.' },
  ]

  return (
    <HuiModal state={state}>
      <HuiModal.Backdrop isDismissable>
        <HuiModal.Container placement="center">
          <HuiModal.Dialog className="!p-0 overflow-hidden liquid-glass-border sm:!max-w-[560px] max-h-[calc(100dvh-2rem)] sm:max-h-[640px] flex flex-col">
            {reward && (
              <div className="flex flex-col relative flex-1 min-h-0">

                {/* close button: absolute top-right, frosted-glass — matches manage_users_modal */}
                <Button
                  isIconOnly
                  variant   ="ghost"
                  size      ="sm"
                  aria-label="Close"
                  onPress   ={state.close}
                  className ="absolute top-3 right-3 z-20 bg-default/40 backdrop-blur-md hover:bg-default/65 liquid-glass-border"
                >
                  <Xmark />
                </Button>

                {/* header: title + description, pr-10 leaves room for the close button */}
                <div className="px-5 pt-5 pb-3">
                  <p className="text-[17px] font-normal text-foreground/95 truncate leading-tight pr-10" style={{ letterSpacing: '-0.2px' }}>
                    Edit Reward — {reward.name}
                  </p>
                  <p className="text-[12px] text-foreground/40 mt-0.5">
                    Edit access rules and visitor filters
                  </p>
                </div>

                {/* tab bar — underline style, horizontally scrollable on narrow viewports */}
                <div className="relative">
                  <div className="absolute bottom-0 inset-x-0 h-px bg-separator pointer-events-none" />
                  <div className="flex overflow-x-auto overflow-y-hidden scrollbar-hide px-4 gap-0.5">
                    {__tabs.map(({ id, label }) => (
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
                      </button>
                    ))}
                  </div>
                </div>

                {/* tab body — height animates on tab change */}
                <AnimatedTabContent tab_key={tab}>
                  <div className="px-5 py-4">

                    {/* BASIC — name + target project */}
                    {tab === 'basic' && (
                      <div className="space-y-4">

                        <div className="flex flex-col gap-1.5">
                          <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
                            <PenNewSquare size={11} color="currentColor" weight="Bold" />
                            Reward name
                          </label>
                          <Input
                            aria-label ="Reward name"
                            placeholder="e.g. Access to Free"
                            value      ={name}
                            onChange   ={e => set_name(e.target.value)}
                            className  ="bg-white/[0.06]"
                          />
                          <p className="px-1 text-[11px] text-foreground/35">Shown on every checkpoint page.</p>
                        </div>

                        <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden">
                          <div className="px-4 py-3 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <FolderOpen size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                              <div className="min-w-0">
                                <p className="text-[13px] text-foreground/85">Target project</p>
                                <p className="text-[11px] text-foreground/40 truncate">
                                  {target_proj
                                    ? (projects.find(p => p.uuid === target_proj)?.name ?? 'Unknown')
                                    : 'No project assigned'}
                                </p>
                              </div>
                            </div>
                            <Dropdown>
                              <Button variant="secondary" size="sm" className="w-44 justify-between shrink-0 bg-white/[0.06] hover:bg-white/[0.09]">
                                <span className="truncate text-foreground/70">
                                  {target_proj
                                    ? (projects.find(p => p.uuid === target_proj)?.name ?? '—')
                                    : 'No project'}
                                </span>
                                <AltArrowDown size={13} className="opacity-40 shrink-0" />
                              </Button>
                              <Dropdown.Popover placement="bottom end">
                                <Dropdown.Menu
                                  selectionMode    ="single"
                                  selectedKeys     ={target_proj ? new Set([target_proj]) : new Set()}
                                  onSelectionChange={keys => set_target_proj(Array.from(keys as Set<string>)[0] ?? null)}
                                >
                                  <Dropdown.Item id="" textValue="No project"><Label>No project</Label></Dropdown.Item>
                                  {projects.map(p => (
                                    <Dropdown.Item key={p.uuid} id={p.uuid} textValue={p.name}><Label>{p.name}</Label></Dropdown.Item>
                                  ))}
                                </Dropdown.Menu>
                              </Dropdown.Popover>
                            </Dropdown>
                          </div>
                        </div>

                      </div>
                    )}

                    {/* ACCESS — duration / cooldown / max keys / max hours */}
                    {tab === 'access' && (
                      <div className="space-y-4">

                        <div className="grid grid-cols-2 gap-3">

                          <div className="flex flex-col gap-1.5">
                            <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
                              <ClockCircle size={11} color="currentColor" weight="Bold" />
                              Key duration (hours)
                              <span className="ml-auto text-[10px] text-foreground/25 normal-case">{fmt_time(settings.reward_duration)}</span>
                            </label>
                            <Input
                              aria-label ="Key duration in hours"
                              type       ="text"
                              inputMode  ="decimal"
                              value      ={dur_str}
                              onChange   ={e => {
                                const v = e.target.value
                                set_dur_str(v)
                                const n = parseFloat(v)
                                if (!isNaN(n)) set_settings(p => ({ ...p, reward_duration: Math.round(n * 3600) }))
                              }}
                              className  ="bg-white/[0.06]"
                            />
                          </div>

                          <div className="flex flex-col gap-1.5">
                            <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
                              <Key size={11} color="currentColor" weight="Bold" />
                              Max keys per visitor (lifetime)
                            </label>
                            <Input
                              aria-label ="Max lifetime keys per visitor"
                              type       ="number"
                              value      ={String(settings.max_keys)}
                              onChange   ={e => set_settings(p => ({ ...p, max_keys: Number(e.target.value) }))}
                              className  ="bg-white/[0.06]"
                            />
                          </div>

                          <div className="flex flex-col gap-1.5">
                            <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
                              <Hourglass size={11} color="currentColor" weight="Bold" />
                              Cooldown (hours)
                              <span className="ml-auto text-[10px] text-foreground/25 normal-case">{fmt_time(settings.cooldown)}</span>
                            </label>
                            <Input
                              aria-label ="Cooldown between claims in hours"
                              type       ="text"
                              inputMode  ="decimal"
                              value      ={cool_str}
                              onChange   ={e => {
                                const v = e.target.value
                                set_cool_str(v)
                                const n = parseFloat(v)
                                if (!isNaN(n)) set_settings(p => ({ ...p, cooldown: Math.round(n * 3600) }))
                              }}
                              className  ="bg-white/[0.06]"
                            />
                          </div>

                          <div className="flex flex-col gap-1.5">
                            <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
                              <Calendar size={11} color="currentColor" weight="Bold" />
                              Max hours
                            </label>
                            <Input
                              aria-label ="Max total accumulated hours per visitor"
                              type       ="text"
                              inputMode  ="decimal"
                              value      ={mh_str}
                              onChange   ={e => {
                                const v = e.target.value
                                set_mh_str(v)
                                const n = parseFloat(v)
                                if (!isNaN(n)) set_settings(p => ({ ...p, max_hours: n }))
                              }}
                              className  ="bg-white/[0.06]"
                            />
                          </div>

                        </div>

                        <motion.div
                          layout
                          transition={__discord_expand_transition}
                          className ="rounded-2xl bg-default/30 border border-separator overflow-hidden"
                        >
                          <div className="px-4 py-3 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <UserRounded size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                              <div className="min-w-0">
                                <p className="text-[13px] text-foreground/85">Require Discord OAuth</p>
                                <p className="text-[11px] text-foreground/40 truncate">
                                  Visitors must sign in with Discord before claiming.
                                </p>
                              </div>
                            </div>
                            <Switch
                              isSelected={settings.require_dc_oauth2}
                              onChange   ={v => set_settings(p => ({
                                ...p,
                                require_dc_oauth2     : v,
                                require_discord_server: v ? p.require_discord_server : false,
                              }))}
                              className  ="shrink-0 overflow-visible"
                            >
                              <Switch.Control className="!overflow-visible"><Switch.Thumb /></Switch.Control>
                            </Switch>
                          </div>

                          <AnimatePresence initial={false}>
                            {settings.require_dc_oauth2 && (
                              <motion.div
                                key        ="discord-server-section"
                                initial    ={{ height: 0 }}
                                animate    ={{ height: 'auto' }}
                                exit       ={{ height: 0 }}
                                transition ={settings.require_dc_oauth2 ? __discord_expand_transition : __discord_collapse_transition}
                                className  ="overflow-hidden border-t border-separator"
                              >
                                <div className="px-4 py-3 flex items-center justify-between gap-3">
                                  <div className="flex items-center gap-3 min-w-0">
                                    <ShieldCheck size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                                    <div className="min-w-0">
                                      <p className="text-[13px] text-foreground/85">Discord server required</p>
                                      <p className="text-[11px] text-foreground/40 truncate">
                                        Visitors must join the selected community server before claiming.
                                      </p>
                                    </div>
                                  </div>
                                  <Switch
                                    isSelected={settings.require_discord_server}
                                    onChange   ={v => {
                                      set_settings(p => ({ ...p, require_discord_server: v }))
                                      if (v) reveal_discord_gate()
                                    }}
                                    className  ="shrink-0 overflow-visible"
                                  >
                                    <Switch.Control className="!overflow-visible"><Switch.Thumb /></Switch.Control>
                                  </Switch>
                                </div>

                                <AnimatePresence initial={false}>
                                  {settings.require_discord_server && (
                                    <motion.div
                                      key        ="discord-server-fields"
                                      initial    ={{ height: 0 }}
                                      animate    ={{ height: 'auto' }}
                                      exit       ={{ height: 0 }}
                                      transition ={settings.require_discord_server ? __discord_expand_transition : __discord_collapse_transition}
                                      className  ="overflow-hidden"
                                    >
                                      <div ref={discord_gate_ref} className="px-4 pb-3 pt-0 space-y-2.5">
                                        {discord_guilds.length > 0 && (
                                          <div className="flex items-center justify-between gap-3">
                                            <div className="min-w-0">
                                              <p className="text-[12px] text-foreground/65">Connected server</p>
                                              <p className="text-[11px] text-foreground/35 truncate">
                                                {settings.discord_server_id
                                                  ? (discord_guilds.find(g => g.guild_id === settings.discord_server_id)?.guild_name ?? settings.discord_server_id)
                                                  : 'Pick a server'}
                                              </p>
                                            </div>
                                            <Dropdown>
                                              <Button variant="secondary" size="sm" className="w-44 justify-between shrink-0 bg-white/[0.06] hover:bg-white/[0.09]">
                                                <span className="truncate text-foreground/70">
                                                  {settings.discord_server_id
                                                    ? (discord_guilds.find(g => g.guild_id === settings.discord_server_id)?.guild_name ?? 'Manual ID')
                                                    : guilds_loading ? 'Loading...' : 'Select...'}
                                                </span>
                                                <AltArrowDown size={13} className="opacity-40 shrink-0" />
                                              </Button>
                                              <Dropdown.Popover placement="bottom end">
                                                <Dropdown.Menu
                                                  selectionMode    ="single"
                                                  selectedKeys     ={settings.discord_server_id ? new Set([settings.discord_server_id]) : new Set()}
                                                  onSelectionChange={keys => {
                                                    const picked = Array.from(keys as Set<string>)[0]
                                                    if (picked) set_settings(p => ({ ...p, discord_server_id: picked }))
                                                  }}
                                                >
                                                  {discord_guilds.map(g => (
                                                    <Dropdown.Item key={g.guild_id} id={g.guild_id} textValue={g.guild_name}>
                                                      <Label>{g.guild_name}</Label>
                                                    </Dropdown.Item>
                                                  ))}
                                                </Dropdown.Menu>
                                              </Dropdown.Popover>
                                            </Dropdown>
                                          </div>
                                        )}

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                          <Input
                                            aria-label ="Discord server ID"
                                            placeholder="Server ID"
                                            value      ={settings.discord_server_id ?? ''}
                                            onChange   ={e => set_settings(p => ({ ...p, discord_server_id: e.target.value }))}
                                            className  ="bg-white/[0.06]"
                                          />

                                          <Input
                                            aria-label ="Discord invite link"
                                            placeholder="https://discord.gg/..."
                                            value      ={settings.discord_server_invite ?? ''}
                                            onChange   ={e => set_settings(p => ({ ...p, discord_server_invite: e.target.value }))}
                                            className  ="bg-white/[0.06]"
                                          />
                                        </div>

                                        {guilds_error && (
                                          <div className="px-1 py-1 flex items-center justify-between gap-3">
                                            <div className="min-w-0">
                                              <p className="text-[13px] font-normal text-foreground/85 leading-tight">
                                                Discord connection needed
                                              </p>
                                              <p className="text-[11px] text-foreground/45 leading-relaxed">
                                                {guilds_error}. Manual server IDs only work after the server is connected to this account.
                                              </p>
                                            </div>
                                            <Button
                                              size     ="sm"
                                              variant  ="primary"
                                              onPress  ={open_discord_integrations}
                                              className="h-8 px-3 text-[11px] font-normal shrink-0"
                                            >
                                              Open Discord Bot
                                            </Button>
                                          </div>
                                        )}

                                        {!guilds_error && !guilds_loading && discord_guilds.length === 0 && (
                                          <div className="px-1 py-1 flex items-center justify-between gap-3">
                                            <div className="min-w-0">
                                              <p className="text-[13px] font-normal text-foreground/85 leading-tight">
                                                No connected servers found
                                              </p>
                                              <p className="text-[11px] text-foreground/45 leading-relaxed">
                                                Connect the server in Discord Bot integrations before using this gate.
                                              </p>
                                            </div>
                                            <Button
                                              size     ="sm"
                                              variant  ="primary"
                                              onPress  ={open_discord_integrations}
                                              className="h-8 px-3 text-[11px] font-normal shrink-0"
                                            >
                                              Open Discord Bot
                                            </Button>
                                          </div>
                                        )}
                                      </div>
                                    </motion.div>
                                  )}
                                </AnimatePresence>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </motion.div>

                        <p className="px-1 text-[11px] text-foreground/40 leading-relaxed">
                          Duration: how long a key stays active. Cooldown: wait between claims. Max keys: simultaneous active keys per visitor. Max hours: cap on accumulated extensions (0 = no cap).
                        </p>

                      </div>
                    )}

                    {/* BEHAVIOR — action-row toggles */}
                    {tab === 'behavior' && (
                      <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden divide-y divide-separator">
                        {__toggles.map(({ key, icon: Icon, label, desc, danger }) => {
                          const checked = settings[key] as boolean
                          return (
                            <div key={key} className="px-4 py-3 flex items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <Icon
                                  size  ={15}
                                  color ="currentColor"
                                  weight="Bold"
                                  className={cn('shrink-0', danger ? 'text-danger/70' : 'text-foreground/45')}
                                />
                                <div className="min-w-0">
                                  <p className="text-[13px] text-foreground/85">{label}</p>
                                  <p className="text-[11px] text-foreground/40 truncate">{desc}</p>
                                </div>
                              </div>
                              <Switch
                                isSelected={checked}
                                onChange   ={v => set_settings(p => ({ ...p, [key]: v }))}
                                className  ="shrink-0 overflow-visible"
                              >
                                <Switch.Control className="!overflow-visible"><Switch.Thumb /></Switch.Control>
                              </Switch>
                            </div>
                          )
                        })}
                      </div>
                    )}

                    {/* FILTERS — blocked browsers + blocked countries */}
                    {tab === 'filters' && (
                      <div className="space-y-3">

                        <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden">
                          <div className="px-4 py-3 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <LinkRound size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                              <div className="min-w-0">
                                <p className="text-[13px] text-foreground/85">Blocked browsers</p>
                                <p className="text-[11px] text-foreground/40 truncate">
                                  {settings.blocked_browsers.length > 0
                                    ? settings.blocked_browsers.join(', ')
                                    : 'No browsers blocked'}
                                </p>
                              </div>
                            </div>
                            <Dropdown>
                              <Button variant="secondary" size="sm" className="w-44 justify-between shrink-0 bg-white/[0.06] hover:bg-white/[0.09]">
                                <span className="truncate text-foreground/70">
                                  {settings.blocked_browsers.length > 0
                                    ? `${settings.blocked_browsers.length} selected`
                                    : 'Select...'}
                                </span>
                                <AltArrowDown size={13} className="opacity-40 shrink-0" />
                              </Button>
                              <Dropdown.Popover placement="bottom end">
                                <Dropdown.Menu
                                  selectionMode    ="multiple"
                                  selectedKeys     ={new Set(settings.blocked_browsers)}
                                  onSelectionChange={keys => set_settings(p => ({ ...p, blocked_browsers: Array.from(keys as Set<string>) }))}
                                >
                                  {__browser_options.map(b => (
                                    <Dropdown.Item key={b.id} id={b.id} textValue={b.name}><Label>{b.name}</Label></Dropdown.Item>
                                  ))}
                                </Dropdown.Menu>
                              </Dropdown.Popover>
                            </Dropdown>
                          </div>
                        </div>

                        <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden">
                          <div className="px-4 py-3 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <Earth size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                              <div className="min-w-0">
                                <p className="text-[13px] text-foreground/85">Blocked countries</p>
                                <p className="text-[11px] text-foreground/40 truncate">
                                  {settings.blocked_countries.length > 0
                                    ? settings.blocked_countries.map(code => {
                                        const c = __country_options.find(o => o.code === code)
                                        return c ? `${c.flag} ${c.code}` : code
                                      }).join(' · ')
                                    : 'No countries blocked'}
                                </p>
                              </div>
                            </div>
                            <Dropdown>
                              <Button variant="secondary" size="sm" className="w-44 justify-between shrink-0 bg-white/[0.06] hover:bg-white/[0.09]">
                                <span className="truncate text-foreground/70">
                                  {settings.blocked_countries.length > 0
                                    ? `${settings.blocked_countries.length} selected`
                                    : 'Select...'}
                                </span>
                                <AltArrowDown size={13} className="opacity-40 shrink-0" />
                              </Button>
                              <Dropdown.Popover placement="bottom end">
                                <Dropdown.Menu
                                  selectionMode    ="multiple"
                                  selectedKeys     ={new Set(settings.blocked_countries)}
                                  onSelectionChange={keys => set_settings(p => ({ ...p, blocked_countries: Array.from(keys as Set<string>) }))}
                                >
                                  {__country_options.map(c => (
                                    <Dropdown.Item key={c.code} id={c.code} textValue={c.name}><Label>{c.flag} {c.name}</Label></Dropdown.Item>
                                  ))}
                                </Dropdown.Menu>
                              </Dropdown.Popover>
                            </Dropdown>
                          </div>
                        </div>

                        <p className="px-1 text-[11px] text-foreground/40 leading-relaxed">
                          Visitors using the selected browsers or coming from the selected countries are blocked from claiming.
                        </p>

                      </div>
                    )}

                  </div>
                </AnimatedTabContent>

                {/* footer: Cancel + Save, always visible */}
                <div className="px-5 py-3 border-t border-separator flex items-center justify-end gap-2 shrink-0">
                  <Button variant="secondary" size="sm" onPress={state.close} isDisabled={saving}>
                    Cancel
                  </Button>
                  <Button
                    variant   ="primary"
                    size      ="sm"
                    isDisabled={saving}
                    onPress   ={handle_save}
                  >
                    {saving ? 'Saving...' : 'Save Changes'}
                  </Button>
                </div>

              </div>
            )}
          </HuiModal.Dialog>
        </HuiModal.Container>
      </HuiModal.Backdrop>
    </HuiModal>
  )

}
