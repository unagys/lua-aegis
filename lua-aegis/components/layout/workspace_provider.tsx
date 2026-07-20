'use client'

import { createContext, useContext,
         useCallback, useEffect, useState }      from 'react'
import { csrf_fetch }                            from '@/lib/utils'
import { toast }                                 from '@hui-component/toast'
import type { workspace_context,
              workspace_permission,
              workspace_summary }               from '@/models'
import { has_workspace_permission }              from '@/lib/workspace_permissions'

interface workspace_context_value {
  active          : workspace_context | null
  workspaces      : workspace_summary[]
  load_error      : string | null
  is_loading      : boolean
  is_switching    : boolean
  // - true once the workspace context has settled. nav gating stays permissive until then so a - \\
  // - slow/failed load never hides the owner's own navigation (server still enforces access).  - \\
  permission_ready: boolean
  can             : (permission: workspace_permission) => boolean
  switch_to       : (owner_id: string) => Promise<void>
}

const WorkspaceContext = createContext<workspace_context_value>({
  active          : null,
  workspaces      : [],
  load_error      : null,
  is_loading      : true,
  is_switching    : false,
  permission_ready: false,
  can             : () => false,
  switch_to       : async () => {},
})

/**
 * @description provide live workspace context to dashboard navigation and permission-aware controls.
 * @param {{ children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
export function WorkspaceProvider({ children }: { children: React.ReactNode }) {

  const [active,       set_active]       = useState<workspace_context | null>(null)
  const [workspaces,   set_workspaces]   = useState<workspace_summary[]>([])
  const [load_error,   set_load_error]   = useState<string | null>(null)
  const [is_loading,   set_is_loading]   = useState(true)
  const [is_switching, set_is_switching] = useState(false)

  const load_context = useCallback(async (): Promise<void> => {
    try {
      const response = await fetch('/api/v3/workspaces')
      const json     = await response.json().catch(() => null)
      if (!response.ok || !json?.data?.active) {
        set_active(null)
        set_workspaces([])
        set_load_error(json?.error ?? 'Workspace context could not be loaded.')
        return
      }
      set_load_error(null)
      set_active(json.data.active as workspace_context)
      set_workspaces(Array.isArray(json.data.workspaces) ? json.data.workspaces as workspace_summary[] : [])
    } catch {
      set_active(null)
      set_workspaces([])
      set_load_error('Workspace context could not be loaded.')
    } finally {
      set_is_loading(false)
    }
  }, [])

  useEffect(() => { void load_context() }, [load_context])

  // - re-validate when the tab regains focus: if the owner revoked this member or narrowed scope - \\
  // - mid-session, the server now serves a different active workspace — refresh so the UI stops   - \\
  // - rendering stale access instead of silently showing another workspace's (empty) data.        - \\
  useEffect(() => {
    const on_visible = (): void => { if (document.visibilityState === 'visible') void load_context() }
    document.addEventListener('visibilitychange', on_visible)
    window.addEventListener('focus', on_visible)
    return () => {
      document.removeEventListener('visibilitychange', on_visible)
      window.removeEventListener('focus', on_visible)
    }
  }, [load_context])

  const can = useCallback((permission: workspace_permission): boolean => {
    if (!active) return false
    return has_workspace_permission(active.is_owner, active.permissions, permission)
  }, [active])

  const switch_to = async (owner_id: string): Promise<void> => {
    if (is_switching || active?.owner_id === owner_id) return
    set_is_switching(true)
    try {
      const response = await csrf_fetch('/api/v3/workspaces/active', {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ owner_id }),
      })
      const json = await response.json().catch(() => null)
      if (response.ok) {
        window.location.assign(json?.data?.redirect_to ?? '/dashboard')
        return
      }
      toast.danger(json?.error ?? 'Could not switch workspace. Please try again.')
    } catch {
      toast.danger('Could not switch workspace. Please try again.')
    } finally {
      set_is_switching(false)
    }
  }

  const permission_ready = !is_loading && active != null

  return (
    <WorkspaceContext.Provider value={{ active, workspaces, load_error, is_loading, is_switching, permission_ready, can, switch_to }}>
      {children}
    </WorkspaceContext.Provider>
  )

}

/**
 * @description consume active workspace state and capability checks.
 * @returns {workspace_context_value}
 */
export function useWorkspace(): workspace_context_value {

  return useContext(WorkspaceContext)

}
