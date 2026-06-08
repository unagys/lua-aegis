'use client'

// - add script modal — accordion-stepper: name → settings → file, then a ready panel - \\
import { useState, useRef }            from 'react'
import { motion, AnimatePresence }     from 'motion/react'
import { AppModal }                    from '@hui-component/modal'
import { Button }                      from '@hui-component/button'
import { Switch }                      from '@hui-component/switch'
import { Chip }                        from '@hui-component/chip'
import { Separator }                   from '@hui-component/separator'
import { UploadMinimalistic,
         ArrowRight }                   from '@solar-icons/react'
import { toast }                       from '@hui-component/toast'
import { csrf_fetch }                  from '@/lib/utils'
import { plan_allows_ffa }             from '@/lib/plan_limits'
import type { useOverlayState }        from '@hui-component/modal'
import type { account_plan }           from '@/models'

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

// - step order; ids double as keys - \\
const __steps = [
  { id: 'name',     title: 'Name your script'    },
  { id: 'settings', title: 'Configure settings'  },
  { id: 'file',     title: 'Upload script file'  },
] as const

// - smooth expand/collapse for the active step body, matching the reference accordion feel - \\
const __panel_motion = {
  initial   : { height: 0,      opacity: 0 },
  animate   : { height: 'auto', opacity: 1 },
  exit      : { height: 0,      opacity: 0 },
  transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] as const },
}

// !!! ADD SCRIPT MODAL !!! \\

/**
 * @description stepper modal for creating a new script inside a project — name, settings, then
 *   file upload reveal one step at a time, closing with a "ready" confirmation panel.
 * @param {add_script_modal_props} props - plan, target project, overlay state, created callback
 * @returns {JSX.Element}
 */
export function AddScriptModal({ plan, project_uuid, state, on_created }: add_script_modal_props) {

  const __ffa_allowed = plan_allows_ffa(plan)

  const [step,     set_step]     = useState(0)
  const [created,  set_created]  = useState(false)
  const [name,     set_name]     = useState('')
  const [settings, set_settings] = useState<add_script_settings>({
    ffa_mode   : false,
    silent_mode: false,
    heartbeat  : true,
    fast_mode  : false,
  })
  const [file,   set_file]   = useState<File | null>(null)
  const [saving, set_saving] = useState(false)
  // - clip only while the panel height animates; reveal overflow at rest so focus rings aren't cut - \\
  const [panel_open, set_panel_open] = useState(false)
  const file_ref             = useRef<HTMLInputElement>(null)

  // - reset everything back to a fresh first step - \\
  const reset_form = () => {

    set_step(0)
    set_created(false)
    set_panel_open(false)
    set_name('')
    set_settings({ ffa_mode: false, silent_mode: false, heartbeat: true, fast_mode: false })
    set_file(null)
  }

  const handle_close = () => {

    reset_form()
    state.close()
  }

  const handle_save = async () => {

    if (!project_uuid) return
    if (!name.trim()) { toast.danger('Script name is required'); return }
    if (!file)        { toast.danger('Script file is required'); return }

    set_saving(true)

    try {
      const form = new FormData()
      form.append('name',        name.trim())
      form.append('ffa_mode',    String(settings.ffa_mode))
      form.append('silent_mode', String(settings.silent_mode))
      form.append('heartbeat',   String(settings.heartbeat))
      form.append('fast_mode',   String(settings.fast_mode))
      form.append('file',        file)

      const res  = await csrf_fetch(`/api/v3/projects/${project_uuid}/scripts`, {
        method: 'POST',
        body  : form,
      })
      const json = await res.json()

      if (!json.success) {
        toast.danger(json.error ?? 'Failed to create script')
        return
      }

      set_created(true)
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

  // - one-line summary shown on a collapsed, completed step - \\
  const step_summary = (id: typeof __steps[number]['id']): string => {

    if (id === 'name') return name.trim() || '—'
    if (id === 'file') return file?.name ?? '—'

    const __on = __settings_rows.filter(r => settings[r.key]).map(r => r.label)
    return __on.length ? __on.join(', ') : 'Defaults'
  }

  return (
    <AppModal
      state      ={state}
      title      ="New Script"
      size       ="sm"
      scroll     ="outside"
      dismissable={false}
      footer={
        created
          ? (
            <>
              <Button variant="secondary" onPress={reset_form}>Add another</Button>
              <Button variant="primary" onPress={handle_close}>Done</Button>
            </>
          )
          : <Button variant="ghost" onPress={handle_close}>Cancel</Button>
      }
    >

      {/* - ready panel - */}
      {created ? (
        <div className="flex flex-col items-center gap-3 py-5 text-center">
          <div className="grid size-11 place-items-center rounded-2xl bg-success/15 text-success">
            <span className="text-[22px] leading-none">✓</span>
          </div>
          <div>
            <p className="text-[15px] font-semibold text-foreground/90">Your script is ready</p>
            <p className="mt-1 text-[12px] text-foreground/40">
              {name.trim() || 'The script'} is set up and ready to protect.
            </p>
          </div>
        </div>
      ) : (

        // - accordion stepper - \\
        <div className="flex flex-col gap-1">
          {__steps.map((s, i) => {

            const __active    = i === step
            const __completed = i < step
            const __clickable = __completed && !saving

            return (
              <div
                key      ={s.id}
                className={
                  __active
                    ? 'rounded-2xl bg-foreground/[0.05] px-3.5 py-3 ring-1 ring-foreground/10'
                    : 'px-1.5'
                }
              >

                {/* - step header - */}
                <button
                  type     ="button"
                  disabled ={!__clickable}
                  onClick  ={__clickable ? () => set_step(i) : undefined}
                  className={`flex w-full items-center justify-between gap-3 text-left ${__active ? '' : 'py-2'} ${__clickable ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  <span
                    className={
                      __active
                        ? 'text-[13px] font-normal text-foreground/90'
                        : __completed
                          ? 'text-[13px] font-medium text-foreground/55 hover:text-foreground/80'
                          : 'text-[13px] font-medium text-foreground/30'
                    }
                  >
                    {s.title}
                  </span>
                  {__completed && (
                    <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-foreground/35">
                      <span className="shrink-0 text-[11px] leading-none text-success/70">✓</span>
                      <span className="truncate">{step_summary(s.id)}</span>
                    </span>
                  )}
                </button>

                {/* - step body (only the active step) - */}
                <AnimatePresence initial={false}>
                  {__active && (
                    <motion.div
                      {...__panel_motion}
                      onAnimationStart   ={() => set_panel_open(false)}
                      onAnimationComplete={() => set_panel_open(true)}
                      style              ={{ overflow: panel_open ? 'visible' : 'hidden' }}
                    >
                      <div className="px-px pt-3">

                        {/* - name - */}
                        {s.id === 'name' && (
                          <input
                            type       ="text"
                            value      ={name}
                            autoFocus
                            onChange   ={e => set_name(e.target.value)}
                            placeholder="my-script"
                            maxLength  ={64}
                            className  ="h-9 w-full rounded-xl bg-foreground/[0.04] px-3 text-[13px] font-normal text-foreground/80 placeholder:text-foreground/20 focus:outline-none"
                          />
                        )}

                        {/* - settings - */}
                        {s.id === 'settings' && (
                          <div className="flex flex-col gap-0">
                            {__settings_rows.map((item, idx) => {
                              const __locked = item.key === 'ffa_mode' && !__ffa_allowed
                              return (
                                <div key={item.key}>
                                  <div className="flex items-center justify-between gap-4 py-2.5">
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-2">
                                        <span className="text-[13px] font-medium text-foreground/70">{item.label}</span>
                                        {item.badge && (
                                          <Chip variant="soft" color={item.badge.color} size="sm">{item.badge.text}</Chip>
                                        )}
                                        {__locked && (
                                          <Chip variant="soft" color="warning" size="sm">Pro plan required</Chip>
                                        )}
                                      </div>
                                      <p className="mt-0.5 text-[11px] text-foreground/30">{item.desc}</p>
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
                        )}

                        {/* - file upload - */}
                        {s.id === 'file' && (
                          <>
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
                              className="flex h-9 w-full items-center gap-2 rounded-xl border border-foreground/10 bg-foreground/[0.04] px-3 text-foreground/40 transition-colors hover:bg-foreground/[0.07]"
                            >
                              <UploadMinimalistic size={14} color="currentColor" />
                              <span className="truncate text-[13px]">{file_label}</span>
                            </button>
                          </>
                        )}

                        {/* - step action - */}
                        <div className="mt-3.5 flex justify-start">
                          {s.id === 'file' ? (
                            <Button
                              variant   ="primary"
                              size      ="sm"
                              isDisabled={saving || !name.trim() || !file}
                              onPress   ={handle_save}
                            >
                              {saving ? 'Creating...' : 'Finish'}
                              {!saving && <ArrowRight size={14} color="currentColor" />}
                            </Button>
                          ) : (
                            <Button
                              variant   ="primary"
                              size      ="sm"
                              isDisabled={s.id === 'name' && !name.trim()}
                              onPress   ={() => set_step(i + 1)}
                            >
                              Continue
                              <ArrowRight size={14} color="currentColor" />
                            </Button>
                          )}
                        </div>

                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

              </div>
            )
          })}
        </div>
      )}

    </AppModal>
  )

}
