'use client'

// - one of four project sections. data + handlers come from the parent layout's context so navigating - \\
// - between sections doesn't lose typed edits or refire the fetch.                                    - \\
import { useState }              from 'react'
import { useParams }             from 'next/navigation'
import { Eye,
         EyeClosed,
         InfoCircle }            from '@solar-icons/react'
import { cn }                    from '@/lib/utils'
import { Input, TextArea }       from '@hui-component/input'
import { Switch }                from '@hui-component/switch'
import { Card }                  from '@hui-component/card'
import { Popover }               from '@hui-component/popover'
import { useProjectCtx }         from '../layout'

// !!! TYPES !!! \\

type nav_section = 'project_config' | 'script_config' | 'webhooks' | 'halo_functions'

const __valid_sections: nav_section[] = ['project_config', 'script_config', 'webhooks', 'halo_functions']

// !!! TOGGLE ROW !!! \\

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
    <div className="flex items-center justify-between gap-4 py-3.5 border-b border-foreground/[0.05] last:border-0">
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
        className  ="bg-foreground/[0.04] w-full pr-9"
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

// !!! SECTION PAGE !!! \\

export default function ProjectSectionPage() {

  const params      = useParams()
  const section_raw = typeof params.section === 'string' ? params.section : ''
  const tab: nav_section = (__valid_sections as string[]).includes(section_raw)
    ? (section_raw as nav_section)
    : 'project_config'

  const {
    proj_config, set_proj_config,
    script_cfg,  set_script_cfg,
    webhooks,    set_webhooks,
    halo_enabled, set_halo_enabled,
  } = useProjectCtx()

  switch (tab) {

    // - project (general info: name + description) - \\
    case 'project_config':
      return (
        <div className="space-y-5">
          <h2 className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
            Project
          </h2>
          <Card>
            <div className="px-4 py-4 space-y-5">
              <FieldGroup label="Project Name">
                <Input
                  value    ={proj_config.name}
                  onChange ={e => set_proj_config(p => ({ ...p, name: e.target.value }))}
                  className="bg-foreground/[0.04] w-full"
                />
              </FieldGroup>
              <FieldGroup label="Project Description" hint="Shown on the dashboard.">
                <TextArea
                  value      ={proj_config.description}
                  onChange   ={e => set_proj_config(p => ({ ...p, description: e.target.value }))}
                  rows       ={4}
                  placeholder="Describe what this project does..."
                  className  ="bg-foreground/[0.04] w-full resize-none"
                />
              </FieldGroup>
            </div>
          </Card>
        </div>
      )

    // - project config (script behavior: HWID, limits) - \\
    case 'script_config':
      return (
        <div className="space-y-5">
          <h2 className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
            Project Config
          </h2>
          <Card>
            <div className="px-4 py-4 space-y-5">
              <div className="grid grid-cols-2 gap-4">
                <FieldGroup label="Instance Limit" hint="Max concurrent executors per key." info="Needs Heartbeat on. Without it the server can't see when a session ends, so the limit can't be enforced.">
                  <Input
                    type    ="number"
                    value   ={String(script_cfg.instance_limit)}
                    onChange={e => set_script_cfg(p => ({ ...p, instance_limit: Number(e.target.value) }))}
                    className="bg-foreground/[0.04] w-full"
                  />
                </FieldGroup>
                <FieldGroup label="Roblox Account Limit" hint="Accounts allowed per key.">
                  <Input
                    type    ="number"
                    value   ={String(script_cfg.roblox_account_limit)}
                    onChange={e => set_script_cfg(p => ({ ...p, roblox_account_limit: Number(e.target.value) }))}
                    className="bg-foreground/[0.04] w-full"
                  />
                </FieldGroup>
              </div>
              <FieldGroup label="HWID Reset Cooldown" hint="Hours before a user can reset their HWID again.">
                <div className="flex items-center gap-2">
                  <Input
                    type    ="number"
                    value   ={String(script_cfg.hwid_reset_cooldown)}
                    onChange={e => set_script_cfg(p => ({ ...p, hwid_reset_cooldown: Number(e.target.value) }))}
                    className="bg-foreground/[0.04] w-full"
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
                label   ="Allow Multiple Keys"
                desc    ="Let a user hold more than one key in this project. Whitelisting or redeeming again gives them another key instead of being blocked."
                value   ={script_cfg.allow_multiple_keys}
                onChange={v => set_script_cfg(p => ({ ...p, allow_multiple_keys: v }))}
              />
              <ToggleRow
                label   ="HWIDLess Keys"
                desc    ="Keys skip the hardware-ID check. Any device with a valid key can run the script."
                value   ={script_cfg.hwidless_keys}
                onChange={v => set_script_cfg(p => ({ ...p, hwidless_keys: v }))}
                badge   ="Not Recommended"
              />
              <ToggleRow
                label   ="Delete Keys After They Expire"
                desc    ="Automatically remove expired keys from this project. Frozen keys are never deleted."
                value   ={script_cfg.delete_expired_keys}
                onChange={v => set_script_cfg(p => ({ ...p, delete_expired_keys: v }))}
              />
            </div>
          </Card>
        </div>
      )

    // - webhooks - \\
    case 'webhooks':
      return (
        <div className="space-y-5">
          <h2 className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
            Webhooks
          </h2>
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
          <h2 className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
            Halo Functions
          </h2>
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
