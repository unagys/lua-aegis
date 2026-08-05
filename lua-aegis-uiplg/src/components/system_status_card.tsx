import type { dashboard_snapshot, fixture_state } from '../playground.models'
import { CardEmptyState, CardSkeleton } from './dashboard_card'
import { IconGlyph } from './icon_glyph'

interface system_status_card_props {
  snapshot: dashboard_snapshot
  on_action: (message: string) => void
}

/**
 * Render the compact public service health card from the reference.
 *
 * @param props Dashboard snapshot and action callback.
 * @returns A current status card.
 */
export function SystemStatusCard({ snapshot, on_action }: system_status_card_props) {
  const state: fixture_state = snapshot.state
  const status_item = snapshot.status_items[0]
  const is_degraded = state === 'degraded'
  const title_id = 'system-status-title'

  return (
    <section aria-labelledby={title_id} className={`dashboard_card system_status_card ${is_degraded ? 'is_degraded' : ''}`.trim()} data-testid="card-system-status">
      <header className="status_card_header">
        <div>
          <h2 id={title_id}>Current status</h2>
          <p>Lua Aegis service health</p>
        </div>
        <button aria-label="View system status" className="status_card_icon_button" onClick={() => on_action('System status opened.')} type="button"><IconGlyph name="chart" size={14} /></button>
      </header>
      {state === 'loading' ? <CardSkeleton lines={3} /> : null}
      {state === 'empty' ? <CardEmptyState action={{ label: 'Refresh status', on_click: () => on_action('System status refresh requested.') }} message="Status data will appear after the first workspace sync." /> : null}
      {state === 'default' || state === 'degraded' ? (
        <>
          <div className="overall_status"><strong>{is_degraded ? 'Some systems need attention' : 'All systems operational'}</strong><span aria-hidden="true" className={`overall_status_dot ${is_degraded ? 'is_warn' : ''}`} /></div>
          <div className="status_event_row">
            <span className={`status_badge ${is_degraded ? 'status_badge_warn' : ''}`}>{is_degraded ? 'Degraded' : 'Operational'}</span>
            <strong>{is_degraded ? 'Event pipeline' : status_item?.label}</strong>
            <span className="status_event_date">{is_degraded ? 'Delayed processing' : `${status_item?.value} availability`}</span>
            <p>{is_degraded ? 'Retry queue is draining normally.' : `${status_item?.detail}.`}</p>
          </div>
        </>
      ) : null}
      {status_item ? <span className="sr_only">{is_degraded ? 'Event pipeline processing is delayed.' : `Current service availability ${status_item.value}.`}</span> : null}
    </section>
  )
}
