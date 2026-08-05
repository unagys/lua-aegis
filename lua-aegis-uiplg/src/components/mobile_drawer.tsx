import { useEffect, useRef } from 'react'
import { CloseCircle } from '@solar-icons/react'

import type { nav_group } from '../playground.models'
import { WorkspaceSidebar } from './workspace_sidebar'

interface mobile_drawer_props {
  nav_groups: nav_group[]
  on_close: () => void
  on_navigate: (label: string) => void
  on_workspace_action: () => void
}

/**
 * Render a focusable mobile navigation drawer with Escape dismissal.
 *
 * @param props Drawer callbacks and navigation data.
 * @returns A modal navigation drawer.
 */
export function MobileDrawer({ nav_groups, on_close, on_navigate, on_workspace_action }: mobile_drawer_props) {
  const close_ref = useRef<HTMLButtonElement>(null)
  const panel_ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const previous_overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    close_ref.current?.focus()

    const handle_key_down = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        on_close()
        return
      }

      if (event.key !== 'Tab') {
        return
      }

      const focusable = panel_ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')
      if (!focusable?.length) {
        return
      }

      const first = focusable[0]
      const last = focusable[focusable.length - 1]

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handle_key_down)
    return () => {
      document.removeEventListener('keydown', handle_key_down)
      document.body.style.overflow = previous_overflow
    }
  }, [on_close])

  return (
    <div aria-label="Mobile navigation" aria-modal="true" className="mobile_drawer_layer" data-testid="mobile-drawer" role="dialog">
      <button aria-hidden="true" className="mobile_drawer_scrim" data-testid="drawer-scrim" onClick={on_close} tabIndex={-1} type="button" />
      <div className="mobile_drawer_panel" ref={panel_ref}>
        <div className="mobile_drawer_header">
          <span>Navigation</span>
          <button aria-label="Close navigation" className="icon_button" onClick={on_close} ref={close_ref} type="button">
            <CloseCircle aria-hidden="true" focusable="false" size={20} weight="Linear" />
          </button>
        </div>
        <WorkspaceSidebar
          class_name="mobile_drawer_sidebar"
          is_collapsed={false}
          nav_groups={nav_groups}
          on_navigate={(label) => {
            on_navigate(label)
            on_close()
          }}
          on_workspace_action={on_workspace_action}
        />
      </div>
    </div>
  )
}
