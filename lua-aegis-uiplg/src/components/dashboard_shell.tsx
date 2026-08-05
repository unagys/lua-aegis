import type { ReactNode } from 'react'

import { WorkspaceSidebar } from './workspace_sidebar'
import { WorkspaceTopbar } from './workspace_topbar'

interface dashboard_shell_props {
  children: ReactNode
  viewport: 'desktop' | 'tablet' | 'mobile'
  is_sidebar_collapsed: boolean
  on_toggle_sidebar: () => void
  on_open_drawer: () => void
  on_action: (message: string) => void
  on_navigate: (label: string) => void
  on_workspace_action: () => void
}

/**
 * Compose the reference-matched frame, navigation, topbar, and main region.
 *
 * @param props Shell state, callbacks, and dashboard content.
 * @returns The complete dashboard workspace frame.
 */
export function DashboardShell({
  children,
  viewport,
  is_sidebar_collapsed,
  on_toggle_sidebar,
  on_open_drawer,
  on_action,
  on_navigate,
  on_workspace_action,
}: dashboard_shell_props) {
  return (
    <div className={`workspace_frame ${is_sidebar_collapsed ? 'is_sidebar_collapsed' : ''}`.trim()} data-testid="workspace-frame" data-viewport={viewport}>
      <div className="workspace_layout">
        <WorkspaceSidebar
          is_collapsed={is_sidebar_collapsed}
          on_navigate={on_navigate}
          on_workspace_action={on_workspace_action}
        />
        <div className="workspace_content">
          <WorkspaceTopbar on_action={on_action} on_open_drawer={on_open_drawer} on_toggle_sidebar={on_toggle_sidebar} />
          <main aria-labelledby="dashboard-page-title" className="workspace_main" id="dashboard-main" tabIndex={-1}>
            <h1 className="sr_only" id="dashboard-page-title">Lua Aegis workspace overview</h1>
            {children}
          </main>
        </div>
      </div>
      <span className="workspace_frame_grain" aria-hidden="true" />
      <span className="workspace_frame_glow" aria-hidden="true" />
    </div>
  )
}
