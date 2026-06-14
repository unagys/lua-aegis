'use client'

// - single-user whitelist modal — opened from the per-project "Add Users" button.            - \\
// - thin wrapper around POST /api/v3/projects/:uuid/users (single-shape body). styled to mirror - \\
// - ManageUsersModal: HuiModal primitives, liquid-glass-border dialog, frosted close button.    - \\
import { useEffect, useState,
         type KeyboardEvent }      from 'react'
import { Modal as HuiModal,
         useOverlayState }         from '@hui-component/modal'
import { Button }                  from '@hui-component/button'
import { Input }                   from '@hui-component/input'
import { toast }                   from '@hui-component/toast'
import { Xmark }                   from '@gravity-ui/icons'
import { Calendar,
         PenNewSquare,
         UserRounded }             from '@solar-icons/react'
import { csrf_fetch }              from '@/lib/utils'

// !!! TYPES !!! \\

export interface add_user_modal_project {
  uuid: string
  name: string
}

export interface add_user_modal_props {
  state    : ReturnType<typeof useOverlayState>
  project  : add_user_modal_project | null
  on_added?: () => void
}

// - server contract: discord_id must be a 17-20 digit snowflake. validated client-side so submit - \\
// - stays disabled on garbage input; server re-validates with the same regex (zod).               - \\
const __DISCORD_ID_RE = /^\d{17,20}$/

// !!! ADD USER MODAL !!! \\

/**
 * @description single-user whitelist modal. owns its own form state; parent only passes the
 *   overlay state + target project + optional `on_added` callback (parent uses this to refetch
 *   the project's current page so the new row appears immediately).
 * @param {add_user_modal_props} props
 * @returns {JSX.Element}
 */
export function AddUserModal({ state, project, on_added }: add_user_modal_props) {

  const [discord_id, set_discord_id] = useState('')
  const [days,       set_days]       = useState('')
  const [note,       set_note]       = useState('')
  const [loading,    set_loading]    = useState(false)

  // - reset every input on reopen so a second open on a different project doesn't bleed values - \\
  useEffect(() => {
    if (!state.isOpen) return
    set_discord_id('')
    set_days('')
    set_note('')
  }, [state.isOpen, project?.uuid])

  const __valid_discord = __DISCORD_ID_RE.test(discord_id.trim())
  // - only flag the field once the user has typed something — an empty required field shouldn't shout - \\
  const __show_id_error = discord_id.trim().length > 0 && !__valid_discord

  const handle_submit = async () => {

    if (!project || !__valid_discord) return
    set_loading(true)
    try {
      // - body is the single-shape POST. empty days → permanent (omit expire_time). positive int → - \\
      // - relative shorthand `+Nd` which parse_expire_time on the server resolves to a unix-sec stamp. - \\
      const __body: Record<string, unknown> = {
        discord_id: discord_id.trim(),
      }
      if (note.trim()) __body.note = note.trim()
      const __d = Number(days)
      if (Number.isFinite(__d) && __d > 0) {
        __body.expire_time = `+${Math.floor(__d)}d`
      }

      const res  = await csrf_fetch(`/api/v3/projects/${project.uuid}/users`, {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify(__body),
      })
      const json = await res.json()
      if (!json.success) {
        toast.danger(json.error ?? 'Failed to whitelist user')
        return
      }
      toast.success('User whitelisted')
      on_added?.()
      state.close()
    } catch {
      toast.danger('Network error')
    } finally {
      set_loading(false)
    }

  }

  // - Enter from any field submits when the id is valid — keyboard-first, no reach for the mouse. - \\
  // - guarded on loading so a second Enter mid-request can't double-submit.                        - \\
  const on_enter = (e: KeyboardEvent<HTMLInputElement>) => {

    if (e.key !== 'Enter') return
    e.preventDefault()
    if (!loading && __valid_discord) void handle_submit()

  }

  return (
    <HuiModal state={state}>
      <HuiModal.Backdrop isDismissable>
        <HuiModal.Container placement="center">
          <HuiModal.Dialog className="!p-0 overflow-hidden liquid-glass-border sm:!max-w-[520px] max-h-[calc(100dvh-2rem)] flex flex-col">
            {project && (
              <div className="flex flex-col relative flex-1 min-h-0">

                {/* close button — frosted-glass, matches ManageUsersModal */}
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
                    Add User &mdash; {project.name}
                  </p>
                  <p className="text-[12px] text-foreground/40 mt-0.5">
                    Whitelist a single Discord user
                  </p>
                </div>

                {/* divider — mirrors ManageUsersModal's underline-style tab bar bottom rule */}
                <div className="h-px bg-separator" />

                {/* body */}
                <div className="px-5 py-4 space-y-4 overflow-y-auto">

                  {/* Discord ID — required */}
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="add-user-discord-id" className="flex items-center gap-1.5 text-[11px] text-foreground/50">
                      <UserRounded size={11} color="currentColor" weight="Bold" />
                      Discord ID <span className="text-danger/70">*</span>
                    </label>
                    <Input
                      id           ="add-user-discord-id"
                      aria-label   ="Discord ID"
                      placeholder  ="e.g. 123456789012345678"
                      value        ={discord_id}
                      onChange     ={e => set_discord_id(e.target.value)}
                      onKeyDown    ={on_enter}
                      autoFocus
                      inputMode    ="numeric"
                      autoComplete ="off"
                      aria-invalid ={__show_id_error}
                      aria-describedby={__show_id_error ? 'add-user-discord-id-error' : undefined}
                      className    ="bg-foreground/[0.06]"
                    />
                    {__show_id_error && (
                      <p id="add-user-discord-id-error" className="text-[11px] text-danger/80">
                        Enter a valid Discord ID (17–20 digits).
                      </p>
                    )}
                  </div>

                  {/* Expiry + Identifier — stack on mobile, two columns from sm up */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">

                    <div className="flex flex-col gap-1.5">
                      <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
                        <Calendar size={11} color="currentColor" weight="Bold" />
                        Expiry (days)
                      </label>
                      <Input
                        aria-label ="Expiry in days"
                        type       ="number"
                        inputMode  ="numeric"
                        min        ="1"
                        placeholder="Permanent if blank"
                        value      ={days}
                        onChange   ={e => set_days(e.target.value)}
                        onKeyDown  ={on_enter}
                        className  ="bg-foreground/[0.06]"
                      />
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
                        <PenNewSquare size={11} color="currentColor" weight="Bold" />
                        Identifier
                      </label>
                      <Input
                        aria-label ="Identifier / note"
                        placeholder="Optional"
                        value      ={note}
                        onChange   ={e => set_note(e.target.value)}
                        onKeyDown  ={on_enter}
                        className  ="bg-foreground/[0.06]"
                      />
                    </div>

                  </div>

                  {/* action row — Cancel left, Whitelist right */}
                  <div className="flex items-center gap-2 pt-1">
                    <Button
                      variant   ="secondary"
                      size      ="sm"
                      isDisabled={loading}
                      onPress   ={state.close}
                    >
                      Cancel
                    </Button>
                    <div className="flex-1" />
                    <Button
                      variant   ="primary"
                      size      ="sm"
                      isDisabled={loading || !__valid_discord}
                      onPress   ={handle_submit}
                    >
                      {loading ? 'Whitelisting...' : 'Whitelist'}
                    </Button>
                  </div>

                </div>

              </div>
            )}
          </HuiModal.Dialog>
        </HuiModal.Container>
      </HuiModal.Backdrop>
    </HuiModal>
  )

}
