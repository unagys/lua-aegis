'use client'

// - broadcast a notification toast to every active session running a script. one POST to the    - \\
// - server, server does the fan-out + DB insert, response reports how many sessions got queued.  - \\
// - matches the single-session SessionMessageModal shape but operates on the whole script.        - \\

import { useEffect, useState } from 'react'
import { AppModal,
         useOverlayState }    from '@hui-component/modal'
import { Button }             from '@hui-component/button'
import { Input }              from '@hui-component/input'
import { TextArea }           from '@heroui/react'
import { toast }              from '@hui-component/toast'
import { csrf_fetch }         from '@/lib/utils'

const __DEFAULT_TITLE = 'Notification'

// !!! TYPES !!! \\

export interface script_broadcast_modal_props {

  state         : ReturnType<typeof useOverlayState>
  project_uuid  : string
  script_uuid   : string
  active_sessions: number | null         // - shown in the header so the owner knows how many they're about to hit - \\

}

// !!! BROADCAST MODAL !!! \\

/**
 * @description compose + send a toast message to ALL active sessions of a script. on submit
 *   POSTs to /api/v3/projects/<uuid>/scripts/<uuid>/broadcast. server enqueues N rows in one
 *   transaction; response reports `{ queued, total_sessions }`.
 * @param {script_broadcast_modal_props} props
 * @returns {JSX.Element}
 */
export function ScriptBroadcastModal({
  state, project_uuid, script_uuid, active_sessions,
}: script_broadcast_modal_props) {

  const [title, set_title] = useState(__DEFAULT_TITLE)
  const [text,  set_text]  = useState('')
  const [busy,  set_busy]  = useState(false)

  // - reset the form whenever the modal reopens - \\
  useEffect(() => {
    if (!state.isOpen) return
    set_title(__DEFAULT_TITLE)
    set_text('')
  }, [state.isOpen])

  const handle_send = async () => {

    const t = title.trim()
    const d = text.trim()
    if (!t)               { toast.danger('Title cannot be empty');       return }
    if (!d)               { toast.danger('Description cannot be empty'); return }
    if (t.length > 64)    { toast.danger('Title too long (max 64 characters)');        return }
    if (d.length > 256)   { toast.danger('Description too long (max 256 characters)'); return }

    set_busy(true)
    try {
      const res = await csrf_fetch(
        `/api/v3/projects/${project_uuid}/scripts/${script_uuid}/broadcast`,
        {
          method : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body   : JSON.stringify({ title: t, desc: d }),
        },
      )
      const json = await res.json().catch(() => ({})) as
        { success?: boolean; data?: { queued: number; total_sessions: number }; error?: string }

      if (res.ok && json.success && json.data) {
        const { queued, total_sessions } = json.data
        if (total_sessions === 0) {
          toast.warning('No active sessions to message')
        } else {
          toast.success(`Queued ${queued} of ${total_sessions} sessions`)
        }
        state.close()
      } else {
        toast.danger(json.error ?? 'Failed to broadcast')
      }
    } catch {
      toast.danger('Network error')
    } finally {
      set_busy(false)
    }

  }

  const __count_label = active_sessions == null
    ? 'active session count unknown'
    : active_sessions === 0
      ? 'no active sessions'
      : `${active_sessions} active ${active_sessions === 1 ? 'session' : 'sessions'}`

  return (
    <AppModal
      state ={state}
      title ="Message All Active Users"
      size  ="sm"
      scroll="outside"
      footer={
        <>
          <Button slot="close" variant="secondary" isDisabled={busy}>Cancel</Button>
          <Button
            variant   ="primary"
            isDisabled={busy || !title.trim() || !text.trim() || (active_sessions != null && active_sessions === 0)}
            onPress   ={handle_send}
          >
            {busy ? 'Sending...' : 'Send to All'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-foreground/45 leading-relaxed">
          Sends an in-game toast to everyone running this script right now. Currently <span className="text-foreground/70 font-medium">{__count_label}</span>.
        </p>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs text-muted">Title</label>
            <Input
              aria-label ="Broadcast title"
              placeholder="e.g. Notification"
              value      ={title}
              onChange   ={e => set_title(e.target.value)}
              maxLength  ={64}
              className  ="bg-default/50"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-xs text-muted">Description</label>
            <TextArea
              aria-label ="Broadcast description"
              placeholder="Type your message..."
              value      ={text}
              onChange   ={e => set_text(e.target.value)}
              rows       ={4}
              maxLength  ={256}
              className  ="bg-default/50 resize-none"
              autoFocus
            />
            <p className="text-[11px] text-foreground/35 px-1 self-end tabular-nums">
              {text.length} / 256
            </p>
          </div>
        </div>
      </div>
    </AppModal>
  )

}
