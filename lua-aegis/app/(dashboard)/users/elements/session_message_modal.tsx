'use client'

// - send a notification toast to a single active session via the unified /actions endpoint - \\
// - the loader displays the title + text as a toast in-game - \\
import { useEffect, useState } from 'react'
import { AppModal,
         useOverlayState }    from '@hui-component/modal'
import { Button }             from '@hui-component/button'
import { Input }              from '@hui-component/input'
import { TextArea }           from '@heroui/react'
import { toast }              from '@hui-component/toast'
import { csrf_fetch }         from '@/lib/utils'

// !!! TYPES !!! \\

export interface session_message_modal_props {
  state       : ReturnType<typeof useOverlayState>
  session_id  : string | null
  project_uuid: string
  user_id     : string
  set_acting  : React.Dispatch<React.SetStateAction<Record<string, 'shutdown' | 'message' | null>>>
}

const __DEFAULT_TITLE = 'Notification'

// !!! SESSION MESSAGE MODAL !!! \\

/**
 * @description compose + send a toast message to a single active session. on submit, posts to the
 *   unified /actions endpoint with `actions: 'message'`. the request blocks server-side until the
 *   loader picks the message up (WS push or HTTP heartbeat drain) and the toast reflects the real
 *   delivery outcome.
 * @param {session_message_modal_props} props
 * @returns {JSX.Element}
 */
export function SessionMessageModal({
  state, session_id, project_uuid, user_id, set_acting,
}: session_message_modal_props) {

  const [title, set_title] = useState(__DEFAULT_TITLE)
  const [text,  set_text]  = useState('')
  const [busy,  set_busy]  = useState(false)

  // - reset form back to defaults each time the modal opens for a (new) session - \\
  useEffect(() => {
    if (!state.isOpen) return
    set_title(__DEFAULT_TITLE)
    set_text('')
  }, [state.isOpen, session_id])

  const handle_send = async () => {

    if (!session_id)   return
    if (!title.trim()) { toast.danger('Title cannot be empty');       return }
    if (!text.trim())  { toast.danger('Description cannot be empty'); return }

    set_busy(true)
    set_acting(prev => ({ ...prev, [session_id]: 'message' }))

    try {
      const res = await csrf_fetch(
        `/api/v3/projects/${project_uuid}/users/${user_id}/sessions/${session_id}/actions`,
        {
          method : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body   : JSON.stringify({
            actions: 'message',
            title  : title.trim(),
            desc   : text.trim(),
          }),
        },
      )
      if (res.ok) {
        const json = await res.json().catch(() => ({})) as { data?: { delivered?: boolean; transport?: string } }
        const __delivered = json.data?.delivered === true
        const __transport = json.data?.transport
        if (__delivered) {
          toast.success(__transport === 'websocket' ? 'Message delivered (instant)' : 'Message delivered')
        } else {
          toast.danger('Message queued — client did not acknowledge in time (likely offline)')
        }
        state.close()
      } else {
        const json = await res.json().catch(() => ({})) as { message?: string }
        toast.danger(json.message ?? 'Failed to queue message')
      }
    } catch {
      toast.danger('Failed to queue message')
    } finally {
      set_busy(false)
      set_acting(prev => ({ ...prev, [session_id]: null }))
    }

  }

  return (
    <AppModal
      state  ={state}
      title  ="Send Message"
      size   ="sm"
      scroll ="outside"
      footer ={
        <>
          <Button slot="close" variant="secondary" isDisabled={busy}>Cancel</Button>
          <Button
            variant   ="primary"
            isDisabled={busy || !title.trim() || !text.trim()}
            onPress   ={handle_send}
          >
            {busy ? 'Sending...' : 'Send'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-foreground/45 leading-relaxed">
          Send a notification toast to this active session. The user sees the title and description below as a toast on their loader.
        </p>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs text-muted">Title</label>
            <Input
              aria-label ="Message title"
              placeholder="e.g. Notification"
              value      ={title}
              onChange   ={e => set_title(e.target.value)}
              className  ="bg-default/50"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-xs text-muted">Description</label>
            <TextArea
              aria-label ="Message description"
              placeholder="Type your message..."
              value      ={text}
              onChange   ={e => set_text(e.target.value)}
              rows       ={4}
              className  ="bg-default/50 resize-none"
              autoFocus
            />
          </div>
        </div>
      </div>
    </AppModal>
  )

}
