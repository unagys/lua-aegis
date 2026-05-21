'use client'

// - confirm modal for restarting a script — bulk-kicks every active session immediately - \\
import { useState }              from 'react'
import { AppModal,
         useOverlayState }       from '@hui-component/modal'
import { Button }                from '@hui-component/button'
import { toast }                 from '@hui-component/toast'
import { csrf_fetch }            from '@/lib/utils'

// !!! TYPES !!! \\

export interface script_restart_modal_props {
  state          : ReturnType<typeof useOverlayState>
  script_uuid    : string | null
  project_uuid   : string | null
  script_name   ?: string
  active_sessions: number | null
  on_done       ?: () => void
}

// !!! SCRIPT RESTART MODAL !!! \\

/**
 * @description warn-confirm modal for the immediate "Restart Script" action. on confirm posts to
 *   /scripts/:script_uuid/restart with no body which the controller treats as "kick now"
 *   (sets expires_at = now-1 for every active session). every connected loader disconnects on its
 *   next heartbeat. parent's `on_done` fires after the bulk-expire so it can refresh active_sessions.
 * @param {script_restart_modal_props} props
 * @returns {JSX.Element}
 */
export function ScriptRestartModal({
  state, script_uuid, project_uuid, script_name, active_sessions, on_done,
}: script_restart_modal_props) {

  const [busy, set_busy] = useState(false)

  const handle_confirm = async () => {

    if (!script_uuid || !project_uuid) return

    set_busy(true)
    try {
      const res = await csrf_fetch(
        `/api/v3/projects/${project_uuid}/scripts/${script_uuid}/restart`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
      )
      const json = await res.json().catch(() => ({})) as { success?: boolean; data?: { kicked?: number }; error?: string }
      if (!json.success) {
        toast.danger(json.error ?? 'Failed to restart script')
        return
      }
      const __kicked = json.data?.kicked ?? 0
      toast.success(__kicked === 0
        ? 'No active sessions to restart'
        : `Restarted — ${__kicked} session${__kicked === 1 ? '' : 's'} will disconnect on next heartbeat`,
      )
      on_done?.()
      state.close()
    } catch {
      toast.danger('Network error')
    } finally {
      set_busy(false)
    }

  }

  return (
    <AppModal
      state  ={state}
      title  ="Restart Script?"
      size   ="sm"
      scroll ="outside"
      footer ={
        <>
          <Button slot="close" variant="secondary" isDisabled={busy}>Cancel</Button>
          <Button variant="danger" isDisabled={busy} onPress={handle_confirm}>
            {busy ? 'Restarting...' : 'Restart Now'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-foreground/55 leading-relaxed">
          <span className="text-foreground/85 font-medium">{script_name ?? 'This script'}</span> will be force-restarted —
          every active session will be kicked on its next heartbeat (~20s).
        </p>
        {active_sessions != null && active_sessions > 0 && (
          <div className="rounded-xl bg-danger/10 border border-danger/20 px-3 py-2.5">
            <p className="text-[12px] text-danger/85">
              {active_sessions} session{active_sessions === 1 ? '' : 's'} currently online will be disconnected.
            </p>
          </div>
        )}
        <p className="text-xs text-foreground/35 leading-relaxed">
          New executions can start again immediately after.
        </p>
      </div>
    </AppModal>
  )

}
