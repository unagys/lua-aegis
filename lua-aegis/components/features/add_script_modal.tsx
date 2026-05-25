'use client'

// - add script modal — name + settings + file upload, mirrors EditScriptModal - \\
import { useState, useRef }       from 'react'
import { AppModal }               from '@hui-component/modal'
import { Button }                 from '@hui-component/button'
import { Switch }                 from '@hui-component/switch'
import { Chip }                   from '@hui-component/chip'
import { Separator }              from '@hui-component/separator'
import { UploadMinimalistic }     from '@solar-icons/react'
import { toast }                  from '@hui-component/toast'
import { csrf_fetch }             from '@/lib/utils'
import { plan_allows_ffa }        from '@/lib/plan_limits'
import { ScriptSyntaxError }      from '@/components/features/script_syntax_error'
import type { useOverlayState }   from '@hui-component/modal'
import type { account_plan }      from '@/models'

// - shape of the v3 SCRIPT_SYNTAX details payload (see err_response in models/idx/response.models.ts). - \\
interface syntax_err_state {
  message      : string
  source_line ?: number
  column      ?: number
  context     ?: string
}

// !!! TYPES !!! \\

export interface add_script_settings {
  ffa_mode   : boolean
  silent_mode: boolean
  heartbeat  : boolean
  fast_mode  : boolean
}

export interface add_script_modal_props {
  plan        : account_plan
  project_uuid: string | null
  state       : ReturnType<typeof useOverlayState>
  on_created ?: (project_uuid: string) => void
}

// - settings row config - \\
const __settings_rows: Array<{
  key  : keyof add_script_settings
  label: string
  desc : string
  badge: { text: string; color: 'danger' | 'success' | 'warning' } | null
}> = [
  {
    key  : 'ffa_mode',
    label: 'FFA Mode',
    desc : 'Anyone can execute without a key — ideal for public scripts. Disables HWID binding and key validation.',
    badge: null,
  },
  {
    key  : 'silent_mode',
    label: 'Silent Mode',
    desc : 'Hides Aegis security output from Roblox dev console. Can make debugging harder if something goes wrong.',
    badge: { text: 'Not Recommended', color: 'danger' },
  },
  {
    key  : 'heartbeat',
    label: 'Heartbeat Connection',
    desc : 'Sends periodic security checks between client and server. Required to kick or monitor users in real time from the dashboard.',
    badge: { text: 'Recommended', color: 'success' },
  },
  {
    key  : 'fast_mode',
    label: 'Fast Mode',
    desc : 'Skips a few security checks so the script loads faster. Don\'t turn it on if you want the script to stay protected.',
    badge: null,
  },
]

// !!! ADD SCRIPT MODAL !!! \\

/**
 * @description modal for creating a new script inside a project
 * @param {add_script_modal_props} props
 * @returns {JSX.Element}
 */
export function AddScriptModal({ plan, project_uuid, state, on_created }: add_script_modal_props) {

  const __ffa_allowed = plan_allows_ffa(plan)

  const [name,     set_name]     = useState('')
  const [settings, set_settings] = useState<add_script_settings>({
    ffa_mode   : false,
    silent_mode: false,
    heartbeat  : true,
    fast_mode  : false,
  })
  const [file,       set_file]       = useState<File | null>(null)
  const [saving,     set_saving]     = useState(false)
  const [syntax_err, set_syntax_err] = useState<syntax_err_state | null>(null)
  const file_ref                     = useRef<HTMLInputElement>(null)

  // - reset form on modal close - \\
  const handle_close = () => {
    set_name('')
    set_settings({ ffa_mode: false, silent_mode: false, heartbeat: true, fast_mode: false })
    set_file(null)
    set_syntax_err(null)
    state.close()
  }

  const handle_save = async () => {

    if (!project_uuid) return
    if (!name.trim()) {
      toast.danger('Script name is required')
      return
    }
    if (!file) {
      toast.danger('Script file is required')
      return
    }

    set_saving(true)
    set_syntax_err(null)

    try {
      const form = new FormData()
      form.append('name',        name.trim())
      form.append('ffa_mode',    String(settings.ffa_mode))
      form.append('silent_mode', String(settings.silent_mode))
      form.append('heartbeat',   String(settings.heartbeat))
      form.append('fast_mode',   String(settings.fast_mode))
      if (file) form.append('file', file)

      const res  = await csrf_fetch(`/api/v3/projects/${project_uuid}/scripts`, {
        method: 'POST',
        body  : form,
      })
      const json = await res.json()

      // - 422 SCRIPT_SYNTAX → render inline diagnostics in the modal instead of a toast. server     - \\
      // - rejected the source before any obfuscation or DB insert ran, so the user can fix the file - \\
      // - and resubmit without losing any quota.                                                     - \\
      if (res.status === 422 && json?.code === 'SCRIPT_SYNTAX') {
        const d = (json.details ?? {}) as Partial<syntax_err_state>
        set_syntax_err({
          message    : json.error ?? 'Syntax error',
          source_line: d.source_line,
          column     : d.column,
          context    : d.context,
        })
        return
      }

      if (!json.success) {
        toast.danger(json.error ?? 'Failed to create script')
        return
      }

      toast.success('Script created')
      handle_close()
      on_created?.(project_uuid)

    } catch {
      toast.danger('Network error')
    } finally {
      set_saving(false)
    }

  }

  const file_label = file
    ? `${file.name} — ${
        file.size < 1024
          ? `${file.size} B`
          : file.size < 1_048_576
            ? `${(file.size / 1024).toFixed(1)} KB`
            : `${(file.size / 1_048_576).toFixed(1)} MB`
      }`
    : 'Upload .lua or .luau'

  return (
    <AppModal
      state      ={state}
      title      ="New Script"
      size       ="sm"
      dismissable={false}
      footer={
        <>
          <Button variant="secondary" onPress={handle_close}>Cancel</Button>
          <Button variant="primary" isDisabled={saving || !name.trim() || !file} onPress={handle_save}>
            {saving ? 'Creating...' : 'Create Script'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">

        {/* - script name section - */}
        <div className="flex flex-col gap-1.5">
          <p className="text-[12px] font-medium text-foreground/40">Script name</p>
          <input
            type       ="text"
            value      ={name}
            onChange   ={e => set_name(e.target.value)}
            placeholder="my-script"
            maxLength  ={64}
            className  ="w-full h-9 px-3 rounded-xl border border-foreground/10 bg-foreground/[0.04] text-[13px] text-foreground/80 placeholder:text-foreground/20 focus:outline-none focus:ring-1 focus:ring-foreground/20"
          />
        </div>

        {/* - settings section - */}
        <div className="flex flex-col gap-1.5">
          <p className="text-[12px] font-medium text-foreground/40">Settings</p>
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
                      isSelected={settings[item.key]}
                      isDisabled={__locked}
                      onChange  ={v => set_settings(prev => ({ ...prev, [item.key]: v }))}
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
        </div>

        {/* - file upload section - */}
        <div className="flex flex-col gap-1.5">
          <p className="text-[12px] font-medium text-foreground/40">
            Script file <span className="text-danger/60">*</span>
          </p>
          <input
            ref     ={file_ref}
            type    ="file"
            accept  =".lua,.luau"
            className="hidden"
            onChange={e => { set_syntax_err(null); set_file(e.target.files?.[0] ?? null) }}
          />
          <button
            type     ="button"
            onClick  ={() => file_ref.current?.click()}
            className="w-full flex items-center gap-2 px-3 h-9 rounded-xl border border-foreground/10 bg-foreground/[0.04] hover:bg-foreground/[0.07] text-foreground/40 transition-colors"
          >
            <UploadMinimalistic size={14} color="currentColor" />
            <span className="text-[13px] truncate">{file_label}</span>
          </button>
        </div>

        {syntax_err && (
          <ScriptSyntaxError
            message     ={syntax_err.message}
            source_line ={syntax_err.source_line}
            column      ={syntax_err.column}
            context     ={syntax_err.context}
            on_dismiss  ={() => set_syntax_err(null)}
          />
        )}

      </div>
    </AppModal>
  )

}
