'use client'

// - edit project modal — scrollable sections layout - \\
import React, { useState, useEffect }  from 'react'
import { AppModal, useOverlayState }    from '@hui-component/modal'
import { Card }                         from '@hui-component/card'
import { Button }                       from '@hui-component/button'
import { Input, TextArea }              from '@hui-component/input'
import { Switch }                       from '@hui-component/switch'
import { cn }                           from '@/lib/utils'
import { Shield,
         CheckCircle,
         Server,
         ArrowRight,
         AltArrowDown,
         FolderOpen,
         Settings,
         Link }                          from '@solar-icons/react'

// !!! TYPES !!! \\

export interface project_data {
  id        : string
  name      : string
  uuid      : string
  created_at: string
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

export interface edit_project_modal_props {
  project  : project_data | null
  on_close : () => void
  on_saved?: (project: project_data, config: project_config, script: script_config, webhooks: webhook_config) => void
}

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
        size       ="sm"
        className  ="shrink-0"
      >
        <Switch.Control><Switch.Thumb /></Switch.Control>
      </Switch>
    </div>
  )
}

// !!! SECTION FRAME !!! \\

/**
 * @description collapsible HeroUI-card section frame — wraps all section content
 * @param {{ title: string; desc: string; icon: React.ReactNode; children: React.ReactNode; default_open?: boolean }} props
 * @returns {JSX.Element}
 */
function Section({
  title,
  desc,
  icon,
  children,
  default_open = true,
}: {
  title       : string
  desc        : string
  icon        : React.ReactNode
  children    : React.ReactNode
  default_open?: boolean
}) {
  const [open, set_open] = useState(default_open)

  return (
    <Card className="overflow-hidden">

      {/* - header — clickable trigger - */}
      <button
        type     ="button"
        onClick  ={() => set_open(v => !v)}
        className="w-full flex items-center gap-3 px-4 py-3.5 text-left group"
      >
        {/* - icon - */}
        <div className="flex items-center justify-center w-8 h-8 rounded-xl shrink-0 bg-white/[0.05] border border-white/[0.07]">
          {icon}
        </div>

        <div className="flex-1 min-w-0">
          <p
            className="text-sm font-semibold leading-none text-foreground/80"
            style={{ letterSpacing: '-0.2px' }}
          >
            {title}
          </p>
          <p className="text-xs text-foreground/35 mt-1 leading-relaxed">{desc}</p>
        </div>

        {/* - chevron - */}
        <AltArrowDown
          size     ={16}
          color    ="currentColor"
          className={cn(
            'shrink-0 transition-transform duration-200 text-foreground/25 group-hover:text-foreground/50',
            open && 'rotate-180',
          )}
        />
      </button>

      {/* - collapsible body - */}
      {open && (
        <div className="px-4 pb-4 border-t border-white/[0.05]">
          <div className="pt-4">{children}</div>
        </div>
      )}

    </Card>
  )
}

// !!! FIELD GROUP !!! \\

/**
 * @description labeled field group — label + optional hint + children
 * @param {{ label: string; hint?: string; children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
function FieldGroup({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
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

// !!! EDIT PROJECT MODAL !!! \\

/**
 * @description edit project modal — lg modal, all sections stacked vertically
 * @param {edit_project_modal_props} props
 * @returns {JSX.Element}
 */
export function EditProjectModal({ project, on_close, on_saved }: edit_project_modal_props) {
  const state                    = useOverlayState()
  const [saving, set_saving]     = useState(false)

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

  // - sync open/close with project prop - \\
  useEffect(() => {
    if (project) {
      set_proj_config({ name: project.name, description: '' })
      set_script_cfg({ instance_limit: 10, roblox_account_limit: 1, allow_hwid_reset: true, allow_hwid_sharing: false, hwid_reset_cooldown: 24, hwidless_keys: false })
      set_webhooks({ execution_logs: '', alert_logs: '', script_deploy: '' })
      set_halo_enabled(false)
      state.open()
    } else {
      state.close()
    }
  }, [project?.id])

  const handle_save = () => {
    if (!project) return
    set_saving(true)
    setTimeout(() => {
      set_saving(false)
      on_saved?.(project, proj_config, script_cfg, webhooks)
      on_close()
    }, 800)
  }

  return (
    <AppModal
      state       ={state}
      title       ={project?.name ?? ''}
      size        ="lg"
      footer={
        <>
          <Button variant="secondary" onPress={on_close}>Cancel</Button>
          <Button variant="primary" isDisabled={saving} onPress={handle_save}>
            {saving ? 'Saving...' : 'Save Changes'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">

        {/* - project config - */}
        <Section
          title="Project Config"
          desc ="Configure the basic details for this project."
          icon={<FolderOpen size={15} color="currentColor" className="text-foreground/50" />}
        >
          <div className="space-y-4">
            <FieldGroup label="Project Name">
              <Input
                value    ={proj_config.name}
                onChange ={e => set_proj_config(p => ({ ...p, name: e.target.value }))}
                className="bg-white/[0.05] w-full"
              />
            </FieldGroup>
            <FieldGroup label="Project Description" hint="Shown on the dashboard.">
              <TextArea
                value      ={proj_config.description}
                onChange   ={e => set_proj_config(p => ({ ...p, description: e.target.value }))}
                rows       ={3}
                placeholder="Describe what this project does..."
                className  ="bg-white/[0.05] w-full resize-none"
              />
            </FieldGroup>
          </div>
        </Section>

        {/* - script configuration - */}
        <Section
          title="Script Configuration"
          desc ="Control execution limits and hardware-ID settings."
          icon={<Settings size={15} color="currentColor" className="text-foreground/50" />}
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <FieldGroup label="Instance Limit" hint="Max concurrent executors per key.">
                <Input
                  type    ="number"
                  value   ={String(script_cfg.instance_limit)}
                  onChange={e => set_script_cfg(p => ({ ...p, instance_limit: Number(e.target.value) }))}
                  className="bg-white/[0.05] w-full"
                />
              </FieldGroup>
              <FieldGroup label="Roblox Account Limit" hint="Accounts allowed per key.">
                <Input
                  type    ="number"
                  value   ={String(script_cfg.roblox_account_limit)}
                  onChange={e => set_script_cfg(p => ({ ...p, roblox_account_limit: Number(e.target.value) }))}
                  className="bg-white/[0.05] w-full"
                />
              </FieldGroup>
            </div>
            <FieldGroup label="HWID Reset Cooldown" hint="Hours before a user can reset their HWID again.">
              <div className="flex items-center gap-2">
                <Input
                  type    ="number"
                  value   ={String(script_cfg.hwid_reset_cooldown)}
                  onChange={e => set_script_cfg(p => ({ ...p, hwid_reset_cooldown: Number(e.target.value) }))}
                  className="bg-white/[0.05] w-full"
                />
                <span className="text-sm text-foreground/35 shrink-0">hours</span>
              </div>
            </FieldGroup>
            <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4">
              <ToggleRow
                label   ="Allow HWID Reset"
                desc    ="Let users reset their hardware ID from the dashboard."
                value   ={script_cfg.allow_hwid_reset}
                onChange={v => set_script_cfg(p => ({ ...p, allow_hwid_reset: v }))}
              />
              <ToggleRow
                label   ="Allow HWID Cloned Key Sharing"
                desc    ="Allow one HWID to be shared across multiple keys."
                value   ={script_cfg.allow_hwid_sharing}
                onChange={v => set_script_cfg(p => ({ ...p, allow_hwid_sharing: v }))}
                badge   ="Not Recommended"
              />
              <ToggleRow
                label   ="HWIDLess Keys"
                desc    ="Keys that don't bind to any hardware ID. Anyone can execute."
                value   ={script_cfg.hwidless_keys}
                onChange={v => set_script_cfg(p => ({ ...p, hwidless_keys: v }))}
                badge   ="Not Recommended"
              />
            </div>
          </div>
        </Section>

        {/* - webhooks - */}
        <Section
          title="Webhooks"
          desc ="Send event payloads to your Discord or HTTP endpoints."
          icon={<Link size={15} color="currentColor" className="text-foreground/50" />}
        >
          <div className="space-y-4">
            {([
              { key: 'execution_logs' as const, label: 'Execution Logs Webhook', hint: 'Fires when a user executes your script.'          },
              { key: 'alert_logs'     as const, label: 'Alert Logs Webhook',      hint: 'Fires on suspicious activity or security alerts.' },
              { key: 'script_deploy'  as const, label: 'Script Deploy Logs',      hint: 'Fires whenever a new script version is deployed.' },
            ]).map(w => (
              <FieldGroup key={w.key} label={w.label} hint={w.hint}>
                <Input
                  value    ={webhooks[w.key]}
                  onChange ={e => set_webhooks(p => ({ ...p, [w.key]: e.target.value }))}
                  className="bg-white/[0.05] w-full font-mono text-xs"
                  placeholder="https://discord.com/api/webhooks/..."
                />
              </FieldGroup>
            ))}
          </div>
        </Section>

        {/* - halo functions - */}
        <Section
          title="Halo Functions"
          desc ="Run your most sensitive logic on our servers instead of the client. Nothing ships with the script, so dumps return nothing."
          icon={<Shield size={15} color="currentColor" className="text-foreground/50" />}
        >
          <div className="space-y-5">

            {/* - concept visual - */}
            <div className="relative rounded-2xl border border-white/[0.06] bg-white/[0.02] p-5 overflow-hidden">
              <div
                className="absolute -top-10 -right-10 w-40 h-40 rounded-full pointer-events-none opacity-40"
                style={{ background: 'radial-gradient(circle, rgba(139,92,246,0.25) 0%, transparent 65%)' }}
              />
              <div className="flex items-center gap-3">
                <div className="flex-1 rounded-xl bg-white/[0.04] border border-white/[0.07] p-3.5">
                  <p className="text-[10px] font-semibold text-foreground/30 uppercase tracking-widest mb-2">Client Script</p>
                  <div className="space-y-1.5">
                    <div className="h-2 rounded-full bg-white/[0.08] w-full" />
                    <div className="h-2 rounded-full bg-white/[0.08] w-3/4" />
                    <div className="flex items-center gap-1.5 mt-2">
                      <div className="h-2 w-2 rounded bg-violet-500/50" />
                      <div className="h-2 rounded-full bg-violet-500/20 w-20" />
                    </div>
                    <p className="text-[10px] text-violet-400/70 font-mono mt-1">halo.run("my_fn")</p>
                  </div>
                </div>
                <div className="flex flex-col items-center gap-1 shrink-0">
                  <ArrowRight size={16} color="rgba(139,92,246,0.6)" />
                  <span className="text-[9px] text-foreground/25 font-mono">secure</span>
                </div>
                <div className="flex-1 rounded-xl bg-white/[0.04] border border-violet-500/20 p-3.5">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-[10px] font-semibold text-violet-400/70 uppercase tracking-widest">Halo Server</p>
                    <Server size={11} color="rgba(139,92,246,0.6)" />
                  </div>
                  <div className="space-y-1.5">
                    <div className="h-2 rounded-full bg-violet-500/15 w-full" />
                    <div className="h-2 rounded-full bg-violet-500/15 w-2/3" />
                    <div className="h-2 rounded-full bg-violet-500/25 w-5/6" />
                  </div>
                  <p className="text-[10px] text-violet-400/50 font-mono mt-2">result returned</p>
                </div>
              </div>
              <div className="mt-4 flex items-start gap-2.5 rounded-xl bg-white/[0.03] border border-white/[0.05] p-3">
                <Shield size={14} color="rgba(139,92,246,0.7)" className="shrink-0 mt-0.5" />
                <p className="text-xs text-foreground/40 leading-relaxed">
                  Sensitive functions are never sent to the client. Memory dumps and decompilers return nothing — your logic stays on the server.
                </p>
              </div>
            </div>

            {/* - features list - */}
            <div className="space-y-2">
              {[
                'Functions execute entirely on Halo servers',
                'Zero bytecode shipped to the Roblox client',
                'Low-latency RPC — results returned in milliseconds',
                'Full Lua environment with sandboxed execution',
              ].map(item => (
                <div key={item} className="flex items-start gap-2">
                  <CheckCircle size={13} color="rgba(139,92,246,0.7)" className="shrink-0 mt-0.5" />
                  <span className="text-xs text-foreground/50">{item}</span>
                </div>
              ))}
            </div>

            {/* - enable toggle - */}
            <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4">
              <ToggleRow
                label   ="Enable Halo Functions"
                desc    ="Run your functions on Lua Aegis servers. This feature is in early access."
                value   ={halo_enabled}
                onChange={set_halo_enabled}
                badge   ="Early Access"
              />
            </div>

          </div>
        </Section>

      </div>
    </AppModal>
  )
}
