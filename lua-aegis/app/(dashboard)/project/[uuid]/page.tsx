'use client'

// - edit project page — settings-style layout - \\
import { useState, useMemo, useEffect } from 'react'
import Link                        from 'next/link'
import { useParams }               from 'next/navigation'
import { useTopbarConfig }         from '@/components/layout/topbar'
import { FolderOpen,
         Settings,
         Link as LinkIcon,
         ArrowLeft,
         CheckCircle,
         Programming,
         Eye,
         EyeClosed,
         InfoCircle }             from '@solar-icons/react'
import { cn, csrf_fetch }          from '@/lib/utils'
import { Button }                  from '@hui-component/button'
import { Input, TextArea }         from '@hui-component/input'
import { Switch }                  from '@hui-component/switch'
import { Card }                    from '@hui-component/card'
import { Popover }                 from '@hui-component/popover'
import { toast }                   from '@hui-component/toast'
import type { account_project }   from '@/models'

// !!! TYPES !!! \\

type nav_section = 'project_config' | 'script_config' | 'webhooks' | 'halo_functions'

type solar_icon = React.ComponentType<{
  size   ?: number
  color  ?: string
  weight ?: 'Bold' | 'Linear' | 'Outline' | 'BoldDuotone'
}>

interface sidebar_item {
  id   : nav_section
  label: string
  Icon : solar_icon
}

interface project_config {
  name       : string
  description: string
}

interface script_config {
  instance_limit       : number
  roblox_account_limit : number
  allow_hwid_reset     : boolean
  allow_hwid_sharing   : boolean
  hwid_reset_cooldown  : number
  hwidless_keys        : boolean
}

interface webhook_config {
  execution_logs: string
  alert_logs    : string
  script_deploy : string
}

// !!! SIDEBAR ITEMS !!! \\


const __sidebar_items: sidebar_item[] = [
  { id: 'project_config', label: 'Project Config',       Icon: FolderOpen as solar_icon },
  { id: 'script_config',  label: 'Script Configuration', Icon: Settings   as solar_icon },
  { id: 'webhooks',       label: 'Webhooks',             Icon: LinkIcon   as solar_icon },
  { id: 'halo_functions', label: 'Halo Functions',       Icon: Programming as solar_icon },
]

// !!! TOGGLE ROW !!! \\

/**
 * @description setting toggle row — label + desc + switch
 * @param {{ label: string; desc: string; value: boolean; onChange: (v: boolean) => void; badge?: string | null }} props
 * @returns {JSX.Element}
 */
function ToggleRow({
  label,
  desc,
  value,
  onChange,
  badge,
}: {
  label   : string
  desc    : string
  value   : boolean
  onChange: (v: boolean) => void
  badge  ?: string | null
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3.5 border-b border-white/[0.05] last:border-0">
      <div className="min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm text-foreground/80 font-medium">{label}</span>
          {badge && (
            <span className={cn(
              'text-[10px] px-1.5 py-0.5 rounded-full font-medium leading-none',
              badge === 'Recommended'     && 'bg-emerald-500/15 text-emerald-400',
              badge === 'Early Access'    && 'bg-violet-500/15 text-violet-400',
              badge === 'Not Recommended' && 'bg-amber-500/15 text-amber-400',
            )}>
              {badge}
            </span>
          )}
        </div>
        <p className="text-xs text-foreground/35 mt-0.5 leading-relaxed">{desc}</p>
      </div>
      <Switch
        isSelected={value}
        onChange   ={v => onChange(v)}
        className  ="shrink-0"
      >
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch>
    </div>
  )
}

// !!! WEBHOOK INPUT !!! \\

/**
 * @description webhook url input with mask/reveal toggle — always editable
 * @param {{ value: string; onChange: (v: string) => void; placeholder?: string }} props
 * @returns {JSX.Element}
 */
function WebhookInput({
  value,
  onChange,
  placeholder,
}: {
  value      : string
  onChange   : (v: string) => void
  placeholder?: string
}) {
  const [revealed, set_revealed] = useState(false)

  return (
    <div className="relative">
      <Input
        type       ={revealed ? 'text' : 'password'}
        value      ={value}
        onChange   ={e => onChange(e.target.value)}
        placeholder={placeholder}
        className  ="bg-white/[0.04] w-full pr-9"
      />
      <button
        type      ="button"
        onClick   ={() => set_revealed(r => !r)}
        className ="absolute right-2.5 top-1/2 -translate-y-1/2 text-foreground/30 hover:text-foreground/60 transition-colors flex items-center"
        aria-label={revealed ? 'Hide webhook' : 'Reveal webhook'}
      >
        {revealed
          ? <EyeClosed size={15} color="currentColor" />
          : <Eye      size={15} color="currentColor" />}
      </button>
    </div>
  )
}

// !!! FIELD GROUP !!! \\

/**
 * @description labeled field group with optional inline hint and info popover
 * @param {{ label: string; hint?: string; info?: string; children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
function FieldGroup({ label, hint, info, children }: { label: string; hint?: string; info?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <p className="text-xs font-medium text-foreground/50">
          {label}
          {hint && <span className="font-normal text-foreground/30 ml-1.5">{hint}</span>}
        </p>
        {info && (
          <Popover>
            <Popover.Trigger>
              <button type="button" aria-label="More info" className="flex items-center text-foreground/25 hover:text-foreground/55 transition-colors">
                <InfoCircle size={13} color="currentColor" />
              </button>
            </Popover.Trigger>
            <Popover.Content className="max-w-56">
              <Popover.Dialog>
                <Popover.Heading className="text-sm font-medium">Heartbeat must be active</Popover.Heading>
                <p className="mt-1.5 text-xs text-foreground/50 leading-relaxed">{info}</p>
              </Popover.Dialog>
            </Popover.Content>
          </Popover>
        )}
      </div>
      {children}
    </div>
  )
}

// !!! EDIT PROJECT PAGE !!! \\

/**
 * @description edit project page — settings-style two-column layout
 * @returns {JSX.Element}
 */
export default function EditProjectPage() {
  const params = useParams()
  const uuid   = typeof params.uuid === 'string' ? params.uuid : ''

  const [tab,     set_tab]     = useState<nav_section>('project_config')
  const [saving,  set_saving]  = useState(false)
  const [saved,   set_saved]   = useState(false)
  const [loading, set_loading] = useState(true)

  const [proj_config, set_proj_config] = useState<project_config>({
    name       : '',
    description: '',
  })

  const [script_cfg, set_script_cfg] = useState<script_config>({
    instance_limit      : 10,
    roblox_account_limit: 1,
    allow_hwid_reset    : true,
    allow_hwid_sharing  : false,
    hwid_reset_cooldown : 24,
    hwidless_keys       : false,
  })

  const [webhooks, set_webhooks] = useState<webhook_config>({
    execution_logs: '',
    alert_logs    : '',
    script_deploy : '',
  })

  const [halo_enabled, set_halo_enabled] = useState(false)

  // - fetch project settings on mount - \\
  useEffect(() => {
    if (!uuid) return
    fetch(`/api/v3/projects/${uuid}`)
      .then(r => r.json())
      .then((res: { success: boolean; data?: { project: account_project } }) => {
        if (!res.success || !res.data) return
        const p  = res.data.project
        const s  = p.settings
        set_proj_config({ name: p.name, description: p.desc })
        set_script_cfg({
          instance_limit      : s.instance_limit,
          roblox_account_limit: s.rbx_account_limit,
          allow_hwid_reset    : s.allow_hwid_reset,
          allow_hwid_sharing  : s.allow_hwid_cloned_keys,
          hwid_reset_cooldown : s.hwid_reset_cd,
          hwidless_keys       : s.hwidless,
        })
        set_webhooks({
          execution_logs: s.exec_logs_wh      ?? '',
          alert_logs    : s.alert_logs_wh     ?? '',
          script_deploy : s.on_deploy_logs_wh ?? '',
        })
      })
      .catch(() => {})
      .finally(() => set_loading(false))
  }, [uuid])

  // - configure topbar mobile drawer with project tabs - \\
  const topbar_items = useMemo(() => __sidebar_items.map(item => ({
    id       : item.id,
    label    : item.label,
    icon     : <item.Icon size={15} color="currentColor" />,
    is_active: tab === item.id,
    on_click : () => set_tab(item.id),
  })), [tab])

  useTopbarConfig(topbar_items, proj_config.name || 'Edit Project', [tab, proj_config.name])

  const handle_save = async () => {
    set_saving(true)
    try {
      const res  = await csrf_fetch(`/api/v3/projects/${uuid}`, {
        method : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({
          name                 : proj_config.name.trim(),
          description          : proj_config.description.trim() || null,
          instance_limit       : script_cfg.instance_limit,
          rbx_account_limit    : script_cfg.roblox_account_limit,
          hwid_reset_cd_h      : script_cfg.hwid_reset_cooldown,
          allow_hwid_reset     : script_cfg.allow_hwid_reset,
          allow_hwid_cloned_keys: script_cfg.allow_hwid_sharing,
          hwidless             : script_cfg.hwidless_keys,
          exec_logs_wh         : webhooks.execution_logs,
          alert_logs_wh        : webhooks.alert_logs,
          deploy_logs_wh       : webhooks.script_deploy,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        toast.danger(json.error ?? 'Failed to save changes')
        return
      }
      set_saved(true)
      setTimeout(() => set_saved(false), 2000)
    } catch {
      toast.danger('Something went wrong. Please try again.')
    } finally {
      set_saving(false)
    }
  }

  // - render active tab content - \\
  const render_content = () => {
    switch (tab) {

      // - project config - \\
      case 'project_config':
        return (
          <div className="space-y-5">
            <div className="flex items-center gap-2.5">
              <FolderOpen size={16} color="rgba(255,255,255,0.45)" />
              <span className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
                Project Config
              </span>
            </div>
            <Card>
              <div className="px-4 py-4 space-y-5">
                <FieldGroup label="Project Name">
                  <Input
                    value    ={proj_config.name}
                    onChange ={e => set_proj_config(p => ({ ...p, name: e.target.value }))}
                    className="bg-white/[0.04] w-full"
                  />
                </FieldGroup>
                <FieldGroup label="Project Description" hint="Shown on the dashboard.">
                  <TextArea
                    value      ={proj_config.description}
                    onChange   ={e => set_proj_config(p => ({ ...p, description: e.target.value }))}
                    rows       ={4}
                    placeholder="Describe what this project does..."
                    className  ="bg-white/[0.04] w-full resize-none"
                  />
                </FieldGroup>
              </div>
            </Card>
          </div>
        )

      // - script configuration - \\
      case 'script_config':
        return (
          <div className="space-y-5">
            <div className="flex items-center gap-2.5">
              <Settings size={16} color="rgba(255,255,255,0.45)" />
              <span className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
                Script Configuration
              </span>
            </div>
            <Card>
              <div className="px-4 py-4 space-y-5">
                <div className="grid grid-cols-2 gap-4">
                  <FieldGroup label="Instance Limit" hint="Max concurrent executors per key." info="Needs Heartbeat on. Without it the server can't see when a session ends, so the limit can't be enforced.">
                    <Input
                      type    ="number"
                      value   ={String(script_cfg.instance_limit)}
                      onChange={e => set_script_cfg(p => ({ ...p, instance_limit: Number(e.target.value) }))}
                      className="bg-white/[0.04] w-full"
                    />
                  </FieldGroup>
                  <FieldGroup label="Roblox Account Limit" hint="Accounts allowed per key.">
                    <Input
                      type    ="number"
                      value   ={String(script_cfg.roblox_account_limit)}
                      onChange={e => set_script_cfg(p => ({ ...p, roblox_account_limit: Number(e.target.value) }))}
                      className="bg-white/[0.04] w-full"
                    />
                  </FieldGroup>
                </div>
                <FieldGroup label="HWID Reset Cooldown" hint="Hours before a user can reset their HWID again.">
                  <div className="flex items-center gap-2">
                    <Input
                      type    ="number"
                      value   ={String(script_cfg.hwid_reset_cooldown)}
                      onChange={e => set_script_cfg(p => ({ ...p, hwid_reset_cooldown: Number(e.target.value) }))}
                      className="bg-white/[0.04] w-full"
                    />
                    <span className="text-sm text-foreground/35 shrink-0">hours</span>
                  </div>
                </FieldGroup>
              </div>
            </Card>
            <Card>
              <div className="px-4">
                <ToggleRow
                  label   ="Allow HWID Reset"
                  desc    ="Let users reset their hardware ID from the dashboard."
                  value   ={script_cfg.allow_hwid_reset}
                  onChange={v => set_script_cfg(p => ({ ...p, allow_hwid_reset: v }))}
                />
                <ToggleRow
                  label   ="Allow HWID Cloned Key Sharing"
                  desc    ="Lets one key run on multiple machines that share the same HWID. Useful for server-hopping scripts on VPSes."
                  value   ={script_cfg.allow_hwid_sharing}
                  onChange={v => set_script_cfg(p => ({ ...p, allow_hwid_sharing: v }))}
                />
                <ToggleRow
                  label   ="HWIDLess Keys"
                  desc    ="Keys skip the hardware-ID check. Any device with a valid key can run the script."
                  value   ={script_cfg.hwidless_keys}
                  onChange={v => set_script_cfg(p => ({ ...p, hwidless_keys: v }))}
                  badge   ="Not Recommended"
                />
              </div>
            </Card>
          </div>
        )

      // - webhooks - \\
      case 'webhooks':
        return (
          <div className="space-y-5">
            <div className="flex items-center gap-2.5">
              <LinkIcon size={16} color="rgba(255,255,255,0.45)" />
              <span className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
                Webhooks
              </span>
            </div>
            <p className="text-[13px] text-foreground/35 leading-relaxed">
              Get a Discord ping (or any HTTP webhook) when stuff happens in your project.
            </p>
            <Card>
              <div className="px-4 py-4 space-y-5">
                {([
                  { key: 'execution_logs' as const, label: 'Execution Logs Webhook', hint: 'Fires when a user executes your script.'          },
                  { key: 'alert_logs'     as const, label: 'Alert Logs Webhook',      hint: 'Fires on suspicious activity or security alerts.' },
                  { key: 'script_deploy'  as const, label: 'Script Deploy Logs',      hint: 'Fires whenever a new script version is deployed.' },
                ]).map(w => (
                  <FieldGroup key={w.key} label={w.label} hint={w.hint}>
                    <WebhookInput
                      value      ={webhooks[w.key]}
                      onChange   ={v => set_webhooks(p => ({ ...p, [w.key]: v }))}
                      placeholder="https://discord.com/api/webhooks/..."
                    />
                  </FieldGroup>
                ))}
              </div>
            </Card>
          </div>
        )

      // - halo functions - \\
      case 'halo_functions':
        return (
          <div className="space-y-5">
            <div className="flex items-center gap-2.5">
              <Programming size={16} color="rgba(255,255,255,0.45)" weight="Bold" />
              <span className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
                Halo Functions
              </span>
            </div>
            <p className="text-[13px] text-foreground/35 leading-relaxed">
              Run your most sensitive logic on our servers, not the client. Nothing ships with the script, so a dump leaks nothing.
            </p>
            <Card>
              <div className="px-4">
                <ToggleRow
                  label   ="Enable Halo Functions"
                  desc    ="Run your functions on our servers. Still in early access. Expect rough edges."
                  value   ={halo_enabled}
                  onChange={set_halo_enabled}
                  badge   ="Early Access"
                />
              </div>
            </Card>
          </div>
        )

      default:
        return null
    }
  }

  if (loading) return (
    <div className="space-y-5 animate-pulse">
      <div className="flex items-center gap-3">
        <div className="w-7 h-7 rounded-lg bg-white/[0.05]" />
        <div className="h-5 w-40 rounded-md bg-white/[0.05]" />
      </div>
      <div className="h-48 w-full rounded-xl bg-white/[0.03]" />
    </div>
  )

  return (
    <div className="space-y-6">

      {/* - page header - */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Link href="/scripts">
            <Button variant="ghost" size="sm" isIconOnly aria-label="Back" className="-ml-1">
              <ArrowLeft size={16} color="currentColor" />
            </Button>
          </Link>
          <p className="text-base font-semibold text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
            {proj_config.name}
          </p>
        </div>
        <Button
          variant   ="primary"
          size      ="sm"
          isDisabled={saving}
          onPress   ={handle_save}
        >
          {saved  ? <><CheckCircle size={13} color="currentColor" /> Saved</>
                  : saving ? 'Saving...' : 'Save Changes'}
        </Button>
      </div>

      {/* - two-column: sidebar + content - */}
      <div className="flex gap-7 items-start">

        {/* - sidebar nav - */}
        <aside className="hidden sm:flex flex-col w-52 shrink-0 sticky top-24 gap-0.5">
          {__sidebar_items.map(item => {
            const is_active = item.id === tab
            return (
              <Button
                key      ={item.id}
                variant  ={is_active ? 'secondary' : 'ghost'}
                size     ="sm"
                className="w-full justify-start"
                onPress  ={() => set_tab(item.id)}
              >
                <item.Icon
                  size  ={15}
                  color ={is_active ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.28)'}
                />
                <span>{item.label}</span>
                {is_active && <span className="ml-auto w-1.5 h-1.5 rounded-full bg-success shrink-0" />}
              </Button>
            )
          })}
        </aside>

        {/* - tab content - */}
        <main className="flex-1 min-w-0">
          {render_content()}
        </main>

      </div>
    </div>
  )
}
