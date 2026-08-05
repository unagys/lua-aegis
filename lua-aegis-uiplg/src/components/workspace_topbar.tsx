import { AddCircle, Bell, HamburgerMenu } from '@solar-icons/react'

interface workspace_topbar_props {
  on_toggle_sidebar: () => void
  on_open_drawer: () => void
  on_action: (message: string) => void
}

/**
 * Render the in-frame workspace topbar and its primary action.
 *
 * @param props Topbar interaction callbacks.
 * @returns The semantic workspace header.
 */
export function WorkspaceTopbar({ on_toggle_sidebar, on_open_drawer, on_action }: workspace_topbar_props) {
  return (
    <header className="workspace_topbar">
      <div className="topbar_leading">
        <button
          aria-label="Toggle sidebar"
          className="icon_button topbar_desktop_menu"
          data-testid="toggle-sidebar"
          onClick={on_toggle_sidebar}
          type="button"
        >
          <HamburgerMenu aria-hidden="true" focusable="false" size={21} weight="Linear" />
        </button>
        <button
          aria-label="Open navigation"
          className="icon_button topbar_mobile_menu"
          data-testid="open-drawer"
          onClick={on_open_drawer}
          type="button"
        >
          <HamburgerMenu aria-hidden="true" focusable="false" size={21} weight="Linear" />
        </button>
        <div className="topbar_context">
          <span className="topbar_title">Lua Aegis</span>
          <span className="topbar_subtitle">Dashboard overview</span>
        </div>
      </div>
      <div className="topbar_actions">
        <button aria-label="View notifications" className="icon_button" onClick={() => on_action('Notifications are up to date.')} type="button">
          <Bell aria-hidden="true" focusable="false" size={19} weight="Linear" />
          <span aria-hidden="true" className="notification_dot" />
        </button>
        <button aria-label="Create project" className="primary_button" data-testid="new-action" onClick={() => on_action('Project creation opened.')} type="button">
          <AddCircle aria-hidden="true" focusable="false" size={17} weight="Linear" />
          <span>New</span>
        </button>
      </div>
    </header>
  )
}
