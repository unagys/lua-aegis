'use client'

import { useRef, useState }                       from 'react'
import { csrf_fetch }                             from '@/lib/utils'
import { useWorkspace }                          from '@/components/layout/workspace_provider'
import type { execution_reset_result,
              execution_reset_scope }            from '@/models'
import { Button, LoadingButton }                 from '@hui-component/button'
import { AlertDialog, useOverlayState }          from '@hui-component/alert-dialog'
import { toast }                                 from '@hui-component/toast'
import { DangerTriangle, Restart }               from '@solar-icons/react'

interface execution_reset_dialog_props {
  scope_type : execution_reset_scope
  target_name: string
  project_id?: string
  script_id ?: string
  trigger_size?: 'sm' | 'md' | 'lg'
  on_complete?: (result: execution_reset_result) => void
}

/**
 * @description two-stage confirmation dialog for a non-destructive logical execution reset.
 * @param {execution_reset_dialog_props} props
 * @returns {JSX.Element | null}
 */
export function ExecutionResetDialog({

  scope_type,
  target_name,
  project_id,
  script_id,
  trigger_size = 'sm',
  on_complete,

}: execution_reset_dialog_props) {

  const { active, can } = useWorkspace()
  const state           = useOverlayState()
  const submitting      = useRef(false)
  const [is_resetting, set_is_resetting] = useState(false)
  const [error, set_error] = useState<string | null>(null)

  const allowed = can('executions_clear') && (scope_type !== 'workspace' || active?.is_owner || active?.scope_type === 'account')
  if (!allowed) return null

  const close = (): void => {
    state.close()
    set_error(null)
  }

  const reset = async (): Promise<void> => {
    // - ref guard closes the async window between the click and the is_resetting re-render so a - \\
    // - fast double-press cannot POST two resets (each insert is a new, non-idempotent row).     - \\
    if (submitting.current) return
    submitting.current = true
    set_is_resetting(true)
    set_error(null)
    try {
      const response = await csrf_fetch('/api/v3/executions/reset', {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ scope_type, project_id, script_id }),
      })
      const json = await response.json().catch(() => null)
      if (!response.ok || !json?.data) {
        set_error(json?.error ?? 'Execution reset failed')
        return
      }
      const result = json.data as execution_reset_result
      toast.success(`Executions cleared for ${target_name}`)
      on_complete?.(result)
      close()
    } catch {
      set_error('Network error — execution reset failed')
    } finally {
      submitting.current = false
      set_is_resetting(false)
    }
  }

  const scope_copy = scope_type === 'script'
    ? 'This script and its users will start from zero. Project-wide region, device, game, and executor history stays available.'
    : scope_type === 'project'
      ? 'Every script and user in this project will start from zero. Earlier analytics will be hidden behind the reset boundary.'
      : 'Every project, script, and user in this workspace will start from zero. Earlier analytics will be hidden behind the reset boundary.'

  return (
    <>
      <Button size={trigger_size} variant="danger-soft" onPress={() => state.open()}>
        <Restart size={14} color="currentColor" weight="Bold" /> Clear executions
      </Button>

      <AlertDialog isOpen={state.isOpen} onOpenChange={open => { state.setOpen(open); if (!open) set_error(null) }}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container size="xs">
            <AlertDialog.Dialog>
              <AlertDialog.CloseTrigger aria-label="Close" />
              <AlertDialog.Header>
                <AlertDialog.Icon className="bg-danger/10 text-danger">
                  <DangerTriangle size={20} color="currentColor" weight="Bold" />
                </AlertDialog.Icon>
                <AlertDialog.Heading>Clear execution statistics?</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p className="text-[13px] leading-relaxed text-foreground/50">
                  {scope_copy} {target_name} will show zero immediately. Raw activity remains available in Audit and this reset cannot be undone in the dashboard.
                </p>
                {error && <p className="mt-3 rounded-xl bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</p>}
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="secondary" onPress={close}>Cancel</Button>
                <LoadingButton is_pending={is_resetting} variant="danger" onPress={() => void reset()}>Clear executions</LoadingButton>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>
    </>
  )

}
