import { useCallback, useRef, useState } from 'react'

import { __dashboard_fixtures, __nav_groups } from './playground.fixtures'
import type { fixture_state, viewport_mode } from './playground.models'
import { ActivityCard } from './components/activity_card'
import { DashboardShell } from './components/dashboard_shell'
import { HeroCard } from './components/hero_card'
import { IntegrationCard } from './components/integration_card'
import { MetricCard } from './components/metric_card'
import { MobileDrawer } from './components/mobile_drawer'
import { PlaygroundControls } from './components/playground_controls'
import { SystemStatusCard } from './components/system_status_card'

/**
 * Render the isolated Lua Aegis dashboard component playground.
 *
 * @returns The playground application.
 */
export function App() {
  const [fixture_state, set_fixture_state] = useState<fixture_state>('default')
  const [viewport, set_viewport] = useState<viewport_mode>('desktop')
  const [is_sidebar_collapsed, set_is_sidebar_collapsed] = useState(false)
  const [is_drawer_open, set_is_drawer_open] = useState(false)
  const [announcement, set_announcement] = useState('')
  const drawer_trigger_ref = useRef<HTMLElement | null>(null)
  const snapshot = __dashboard_fixtures[fixture_state]

  const handle_action = useCallback((message: string) => {
    set_announcement(message)
  }, [])

  const handle_viewport_change = useCallback((next_viewport: viewport_mode) => {
    set_viewport(next_viewport)
    set_is_drawer_open(false)
  }, [])

  const handle_close_drawer = useCallback(() => {
    set_is_drawer_open(false)

    window.requestAnimationFrame(() => {
      if (drawer_trigger_ref.current?.isConnected) {
        drawer_trigger_ref.current.focus()
      }
    })
  }, [])

  const handle_open_drawer = useCallback(() => {
    drawer_trigger_ref.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    set_is_drawer_open(true)
  }, [])

  const handle_navigate = useCallback((label: string) => {
    handle_action(`${label} selected in the playground.`)
  }, [handle_action])

  return (
    <div className="playground_page">
      <a className="skip_link" href="#dashboard-main">Skip to dashboard</a>
      <div aria-hidden={is_drawer_open ? true : undefined} className="preview_stage" data-testid="preview-stage" data-viewport={viewport} inert={is_drawer_open ? true : undefined}>
        <DashboardShell
          is_sidebar_collapsed={is_sidebar_collapsed}
          on_action={handle_action}
          on_navigate={handle_navigate}
          on_open_drawer={handle_open_drawer}
          on_toggle_sidebar={() => set_is_sidebar_collapsed((current) => !current)}
          on_workspace_action={() => handle_action('Workspace switcher opened.')}
          viewport={viewport}
        >
          <div className="dashboard_grid">
            <HeroCard on_action={handle_action} snapshot={snapshot.hero} state={snapshot.state} />
            <IntegrationCard on_action={handle_action} snapshot={snapshot.integration} state={snapshot.state} />
            {snapshot.metrics.map((metric) => <MetricCard key={metric.id} on_action={handle_action} snapshot={metric} state={snapshot.state} />)}
            <SystemStatusCard on_action={handle_action} snapshot={snapshot} />
            <ActivityCard on_action={handle_action} snapshot={snapshot} />
          </div>
        </DashboardShell>
      </div>
      <PlaygroundControls fixture_state={fixture_state} is_inert={is_drawer_open} on_fixture_state_change={set_fixture_state} on_viewport_change={handle_viewport_change} viewport={viewport} />
      {is_drawer_open ? <MobileDrawer nav_groups={__nav_groups} on_close={handle_close_drawer} on_navigate={handle_navigate} on_workspace_action={() => handle_action('Workspace switcher opened.')} /> : null}
      <div aria-live="polite" className="sr_only" data-testid="action-announcement">{announcement}</div>
    </div>
  )
}
