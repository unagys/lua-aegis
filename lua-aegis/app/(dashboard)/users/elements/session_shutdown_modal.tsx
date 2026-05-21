'use client'

// - confirm modal for shutting down a single active session via the unified /actions endpoint - \\
// - title + desc inputs become the kick reason that the loader displays before disconnecting - \\
import { useEffect, useState }    from 'react'
import { AppModal,
         useOverlayState }        from '@hui-component/modal'
import { Button }                 from '@hui-component/button'
import { Input }                  from '@hui-component/input'
import { TextArea }               from '@heroui/react'
import { toast }                  from '@hui-component/toast'
import { csrf_fetch }             from '@/lib/utils'
import type { session_view }     from './user_detail_modal'

// !!! TYPES !!! \\

export interface session_shutdown_modal_props {
  state       : ReturnType<typeof useOverlayState>
  session_id  : string | null
  project_uuid: string
  user_id     : string
  set_acting  : React.Dispatch<React.SetStateAction<Record<string, 'shutdown' | 'message' | null>>>
  set_sessions: React.Dispatch<React.SetStateAction<session_view[]>>
}

const __DEFAULT_TITLE = 'Session Expired'
const __DEFAULT_DESC  = 'You have been shutdowned by the owner -- as a request'

// !!! SESSION SHUTDOWN MODAL !!! \\

/**
 * @description confirm modal for force-shutting an active session. on submit, posts to the unified
 *   /actions endpoint with `actions: 'shutdown'` and surfaces the real delivery outcome via toast
 *   (websocket-delivered, heartbeat-fallback, or unacknowledged). on success the session row is
 *   removed from the parent table via `set_sessions`.
 * @param {session_shutdown_modal_props} props
 * @returns {JSX.Element}
 */
export function SessionShutdownModal({
  state, session_id, project_uuid, user_id, set_acting, set_sessions,
}: session_shutdown_modal_props) {

  const [title, set_title] = useState(__DEFAULT_TITLE)
  const [desc,  set_desc]  = useState(__DEFAULT_DESC)
  const [busy,  set_busy]  = useState(false)

  // - reset form back to defaults each time the modal opens for a (new) session - \\
  useEffect(() => {
    if (!state.isOpen) return
    set_title(__DEFAULT_TITLE)
    set_desc(__DEFAULT_DESC)
  }, [state.isOpen, session_id])

  const handle_confirm = async () => {

    if (!session_id)   return
    if (!title.trim()) { toast.danger('Title cannot be empty');       return }
    if (!desc.trim())  { toast.danger('Description cannot be empty'); return }

    set_busy(true)
    set_acting(prev => ({ ...prev, [session_id]: 'shutdown' }))

    try {
      const res = await csrf_fetch(
        `/api/v3/projects/${project_uuid}/users/${user_id}/sessions/${session_id}/actions`,
        {
          method : 'POST',
          headers: { 'Content-Type': 'application/json' },
          // - title/desc become the kick toast on the loader; server falls back to defaults if omitted - \\
          body   : JSON.stringify({ actions: 'shutdown', title: title.trim(), desc: desc.trim() }),
        },
      )
      if (res.ok) {
        const json = await res.json().catch(() => ({})) as { data?: { delivered?: boolean; transport?: string } }
        const __delivered = json.data?.delivered === true
        const __transport = json.data?.transport
        if (__delivered) {
          toast.success('Session shutdown — kick delivered to client')
        } else if (__transport === 'heartbeat') {
          // - HTTP fallback: session is force-expired but the loader won't see the custom kick toast - \\
          // - until its next heartbeat 401s (~20s). it'll still kick — just with the generic reason.   - \\
          toast.success('Session shutdown — loader will disconnect on next heartbeat')
        } else {
          toast.danger('Session shutdown — but client did not acknowledge')
        }
        set_sessions(prev => prev.filter(s => s.session_id !== session_id))
        state.close()
      } else {
        const json = await res.json().catch(() => ({})) as { message?: string }
        toast.danger(json.message ?? 'Failed to shutdown session')
      }
    } catch {
      toast.danger('Failed to shutdown session')
    } finally {
      set_busy(false)
      set_acting(prev => ({ ...prev, [session_id]: null }))
    }

  }

  return (
    <AppModal
      state  ={state}
      title  ="Shutdown Session?"
      size   ="sm"
      scroll ="outside"
      footer ={
        <>
          <Button slot="close" variant="secondary" isDisabled={busy}>Cancel</Button>
          <Button variant="danger" isDisabled={busy} onPress={handle_confirm}>
            {busy ? 'Shutting down...' : 'Shutdown'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-foreground/45 leading-relaxed">
          The session will be force-expired and the loader will kick the user with the title and description below as the reason.
        </p>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs text-muted">Title</label>
            <Input
              aria-label ="Kick title"
              placeholder="e.g. Session Expired"
              value      ={title}
              onChange   ={e => set_title(e.target.value)}
              className  ="bg-default/50"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-xs text-muted">Description</label>
            <TextArea
              aria-label ="Kick description"
              placeholder="e.g. You have been shutdowned by the owner"
              value      ={desc}
              onChange   ={e => set_desc(e.target.value)}
              rows       ={3}
              className  ="bg-default/50 resize-none"
            />
          </div>
        </div>
      </div>
    </AppModal>
  )

}
