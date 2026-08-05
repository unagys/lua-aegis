import type { fixture_state, viewport_mode } from '../playground.models'

interface playground_controls_props {
  fixture_state: fixture_state
  viewport: viewport_mode
  is_inert: boolean
  on_fixture_state_change: (state: fixture_state) => void
  on_viewport_change: (viewport: viewport_mode) => void
}

const __viewport_options: Array<{ id: viewport_mode; label: string }> = [
  { id: 'desktop', label: 'Desktop' },
  { id: 'tablet', label: 'Tablet' },
  { id: 'mobile', label: 'Mobile' },
]

const __state_options: Array<{ id: fixture_state; label: string }> = [
  { id: 'default', label: 'Default' },
  { id: 'loading', label: 'Loading' },
  { id: 'empty', label: 'Empty' },
  { id: 'degraded', label: 'Degraded' },
]

/**
 * Render the development-only controls for viewport and fixture variants.
 *
 * @param props Current controls and state setters.
 * @returns A non-production playground control bar.
 */
export function PlaygroundControls({ fixture_state, viewport, is_inert, on_fixture_state_change, on_viewport_change }: playground_controls_props) {
  return (
    <details aria-hidden={is_inert ? true : undefined} className="playground_devtools" data-testid="playground-controls" inert={is_inert ? true : undefined}>
      <summary aria-label="Open playground controls" className="playground_devtools_summary">
        <span>Playground</span>
        <span className="playground_devtools_summary_hint">Visual controls</span>
      </summary>
      <div className="playground_devtools_panel">
        <div className="playground_devtools_title">
          <span className="playground_kicker">Lua Aegis UI playground</span>
          <strong>Reference preview controls</strong>
        </div>
        <div className="control_groups">
          <fieldset className="control_group">
            <legend>Viewport</legend>
            <div className="segmented_control">
              {__viewport_options.map((option) => (
                <button aria-pressed={viewport === option.id} className={viewport === option.id ? 'is_selected' : ''} data-testid={`viewport-${option.id}`} key={option.id} onClick={() => on_viewport_change(option.id)} type="button">{option.label}</button>
              ))}
            </div>
          </fieldset>
          <fieldset className="control_group">
            <legend>State</legend>
            <div className="segmented_control">
              {__state_options.map((option) => (
                <button aria-pressed={fixture_state === option.id} className={fixture_state === option.id ? 'is_selected' : ''} data-testid={`state-${option.id}`} key={option.id} onClick={() => on_fixture_state_change(option.id)} type="button">{option.label}</button>
              ))}
            </div>
          </fieldset>
        </div>
      </div>
    </details>
  )
}
