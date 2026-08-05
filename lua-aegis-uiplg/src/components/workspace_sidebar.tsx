import { AltArrowDown } from '@solar-icons/react'

import { __nav_groups } from '../playground.fixtures'
import type { nav_group } from '../playground.models'
import { IconGlyph } from './icon_glyph'

interface workspace_sidebar_props {
  is_collapsed: boolean
  on_navigate: (label: string) => void
  on_workspace_action: () => void
  nav_groups?: nav_group[]
  class_name?: string
}

/**
 * Render the Lua Aegis workspace navigation used by the playground shell.
 *
 * @param props Sidebar state and interaction callbacks.
 * @returns A semantic workspace navigation aside.
 */
export function WorkspaceSidebar({
  is_collapsed,
  on_navigate,
  on_workspace_action,
  nav_groups = __nav_groups,
  class_name = '',
}: workspace_sidebar_props) {
  return (
    <aside className={`workspace_sidebar ${is_collapsed ? 'is_collapsed' : ''} ${class_name}`.trim()} data-testid="workspace-sidebar">
      <button aria-label="Lua Aegis seller workspace" className="workspace_identity" onClick={on_workspace_action} type="button">
        <span aria-hidden="true" className="workspace_mark"><IconGlyph name="widget" size={17} /></span>
        <span className="workspace_identity_copy">
          <strong>Lua Aegis</strong>
          <span>luaegis.net</span>
        </span>
        <AltArrowDown aria-hidden="true" className="workspace_identity_chevron" focusable="false" size={16} weight="Linear" />
      </button>

      <nav aria-label="Workspace navigation" className="workspace_navigation">
        {nav_groups.map((group) => (
          <div className="nav_group" key={group.label}>
            <span className="nav_group_label">{group.label}</span>
            {group.items.map((item) => (
              <button
                aria-label={item.label}
                aria-current={item.active ? 'page' : undefined}
                className={`nav_item ${item.active ? 'is_active' : ''}`.trim()}
                data-testid={`nav-${item.id}`}
                key={item.id}
                onClick={() => on_navigate(item.label)}
                title={is_collapsed ? item.label : undefined}
                type="button"
              >
                <IconGlyph name={item.icon} size={18} />
                <span className="nav_item_label">{item.label}</span>
                {item.badge ? <span className="nav_item_badge">{item.badge}</span> : null}
              </button>
            ))}
          </div>
        ))}
      </nav>

      <div className="sidebar_footer">
        <div className="sidebar_profile">
          <span aria-hidden="true" className="profile_avatar">7M</span>
          <span className="sidebar_profile_copy">
            <strong>7M Context</strong>
            <span>Max plan</span>
          </span>
          <span aria-hidden="true" className="profile_status" />
        </div>
      </div>
    </aside>
  )
}
