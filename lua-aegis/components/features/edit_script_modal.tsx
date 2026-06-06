'use client'

// - edit script modal — name field + settings toggles + file upload — calls PATCH api - \\
import { useState, useRef, useEffect }  from 'react'
import { AppModal, useOverlayState }    from '@hui-component/modal'
import { Button }                       from '@hui-component/button'
import { Switch }                       from '@hui-component/switch'
import { Chip }                         from '@hui-component/chip'
import { Separator }                    from '@hui-component/separator'
import { UploadMinimalistic }           from '@solar-icons/react'
import { cn, csrf_fetch }               from '@/lib/utils'
import { plan_allows_ffa }              from '@/lib/plan_limits'
import { toast }                        from '@hui-component/toast'
import type { project_script_item,
              account_plan }            from '@/models'

// !!! TYPES !!! \\

export interface script_settings {
  ffa_mode    : boolean
  dev_consoles: boolean
  heartbeat   : boolean
  fast_mode   : boolean
}

export interface edit_script_modal_props {
  plan        : account_plan
  script      : project_script_item | null
  project_uuid: string | null
  on_close    : () => void
  on_saved?   : (updated: project_script_item) => void
}

// - settings row config - \\
const __settings_rows: Array<{
  key  : keyof script_settings
  label: string
  desc : string
  badge: { text: string; color: 'danger' | 'success' | 'warning' } | null
}> = [
  {
    key  : 'ffa_mode',
    label: 'FFA Mode',
    desc : 'Anyone can run the script. No key needed. Use this when you want it open to everyone.',
    badge: null,
  },
  {
    key  : 'dev_consoles',
    label: 'Silent Mode',
    desc : 'Stops the script from printing to the in-game console. You also lose visibility if something breaks.',
    badge: { text: 'Not Recommended', color: 'danger' },
  },
  {
    key  : 'heartbeat',
    label: 'Heartbeat Connection',
    desc : 'Keeps the session linked to the dashboard. Without it, you cannot kick users or watch sessions live mid-run.',
    badge: { text: 'Recommended', color: 'success' },
  },
  {
    key  : 'fast_mode',
    label: 'Fast Mode',
    desc : 'Skips a few security checks so the script loads faster. Don\'t turn it on if you want the script to stay protected.',
    badge: null,
  },
]

// !!! EDIT SCRIPT MODAL !!! \\

/**
 * @description edit script modal — pre-populates from script prop, saves via PATCH api
 * @param {edit_script_modal_props} props
 * @returns {JSX.Element}
 */
export function EditScriptModal({ plan, script, project_uuid, on_close, on_saved }: edit_script_modal_props) {

  const __ffa_allowed = plan_allows_ffa(plan)
  const state                    = useOverlayState()
  const [settings, set_settings] = useState<script_settings>({
    ffa_mode    : false,
    dev_consoles: false,
    heartbeat   : true,
    fast_mode   : false,
  })
  const [file,   set_file]   = useState<File | null>(null)
  const [saving, set_saving] = useState(false)
  const file_ref             = useRef<HTMLInputElement>(null)

  // - sync state when script changes - \\
  useEffect(() => {
    if (script) {
      set_settings({
        ffa_mode    : script.ffa_mode,
        dev_consoles: script.dev_consoles,
        heartbeat   : script.heartbeat,
        fast_mode   : script.fast_mode,
      })
      set_file(null)
      state.open()
    } else {
      state.close()
    }
  }, [script?.uuid])

  /**
   * @description submit the edit form — sends multipart with settings JSON + optional file
   * @returns {Promise<void>}
   */
  const handle_save = async () => {

    if (!script || !project_uuid) return

    set_saving(true)
    try {
      const form = new FormData()
      form.append('settings', JSON.stringify({
        ffa_mode    : settings.ffa_mode,
        dev_consoles: settings.dev_consoles,
        heartbeat   : settings.heartbeat,
        fast_mode   : settings.fast_mode,
      }))
      if (file) form.append('file', file)

      const res  = await csrf_fetch(`/api/v3/projects/${project_uuid}/scripts/${script.uuid}`, {
        method: 'PATCH',
        body  : form,
      })
      const json = await res.json()

      if (!json.success) {
        toast.danger(json.error ?? 'Could not save changes')
        return
      }

      toast.success('Saved')
      on_saved?.(json.data.script as project_script_item)
      on_close()
    } catch {
      toast.danger('Could not reach the server')
    } finally {
      set_saving(false)
    }

  }

  const file_label = file
    ? `${file.name} — ${
        file.size < 1024
          ? `${file.size} B`
          : file.size < 1048576
            ? `${(file.size / 1024).toFixed(1)} KB`
            : `${(file.size / 1048576).toFixed(1)} MB`
      }`
    : 'Pick a .lua, .luau or .txt file'

  return (
    <AppModal
      state       ={state}
      title       ={script?.name.replace(/\.(lua|luau)$/i, '') ?? ''}
      size        ="md"
      dismissable ={false}
      // - layered frames: settings body keeps the dialog surface + rounded bottom and dips onto the - \\
      // - brighter action footer behind it (footer fills the dialog bottom, squircle-clipped).        - \\
      body_class_name  ="relative z-10 -mx-6 px-6 -mb-12 pb-10 rounded-b-[28px] bg-overlay"
      footer_class_name="!mt-0 -mx-6 -mb-6 px-6 pt-16 pb-5 bg-white/[0.03]"
      footer={
        <>
          <Button variant="secondary" onPress={on_close}>Cancel</Button>
          <Button variant="primary" isDisabled={saving} onPress={handle_save}>
            {/* - loading swap: idle text slides up + out, the spinner row slides up from below into - */}
            {/* - place. idle stays in-flow so it fixes the width (no jump). transform+opacity only.  - */}
            <span className="relative inline-flex items-center justify-center overflow-hidden">
              <span className={cn(
                'inline-flex items-center transition-[translate,opacity] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]',
                saving ? '-translate-y-[140%] opacity-0' : 'translate-y-0 opacity-100',
              )}>
                Save Changes
              </span>
              <span aria-hidden={!saving} className={cn(
                'absolute inset-0 inline-flex items-center justify-center gap-1.5 transition-[translate,opacity] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]',
                saving ? 'translate-y-0 opacity-100' : 'translate-y-[140%] opacity-0',
              )}>
                <svg className="size-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.3" strokeWidth="3" />
                  <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                </svg>
                Saving
              </span>
            </span>
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">

        {/* - settings toggles - */}
        <div className="flex flex-col gap-0">
          {__settings_rows.map((item, idx) => {
            const __locked = item.key === 'ffa_mode' && !__ffa_allowed
            return (
              <div key={item.key}>
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] text-foreground/70 font-medium">{item.label}</span>
                      {item.badge && (
                        <Chip variant="soft" color={item.badge.color} size="sm">{item.badge.text}</Chip>
                      )}
                      {__locked && (
                        <Chip variant="soft" color="warning" size="sm">Pro plan required</Chip>
                      )}
                    </div>
                    <p className="text-[11px] text-foreground/30 mt-0.5">{item.desc}</p>
                  </div>
                  <Switch
                    isSelected ={settings[item.key]}
                    isDisabled ={__locked}
                    onChange   ={v => set_settings(prev => ({ ...prev, [item.key]: v }))}
                  >
                    <Switch.Control>
                      <Switch.Thumb />
                    </Switch.Control>
                  </Switch>
                </div>
                {idx < __settings_rows.length - 1 && <Separator />}
              </div>
            )
          })}
        </div>

        <Separator />

        {/* - file upload - */}
        <div className="flex flex-col gap-1.5">
          <div>
            <span className="text-[13px] text-foreground/70 font-medium">Script file</span>
            <p className="text-[11px] text-foreground/30 mt-0.5">Optional — replaces the current one.</p>
          </div>
          <input
            ref     ={file_ref}
            type    ="file"
            accept  =".lua,.luau,.txt"
            className="hidden"
            onChange={e => set_file(e.target.files?.[0] ?? null)}
          />
          <button
            type     ="button"
            onClick  ={() => file_ref.current?.click()}
            className="w-full flex items-center gap-2 px-3 h-9 rounded-xl outline outline-1 outline-foreground/[0.08] bg-foreground/[0.04] hover:bg-foreground/[0.07] text-foreground/40 transition-colors"
          >
            <UploadMinimalistic size={14} color="currentColor" />
            <span className="text-[13px] truncate">{file_label}</span>
          </button>
        </div>

      </div>
    </AppModal>
  )
}



