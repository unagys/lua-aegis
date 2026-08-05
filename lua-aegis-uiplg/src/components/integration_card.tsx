import type { fixture_state, integration_snapshot } from '../playground.models'
import { CardEmptyState, CardSkeleton } from './dashboard_card'
import { IconGlyph } from './icon_glyph'

interface integration_card_props {
  snapshot: integration_snapshot
  state: fixture_state
  on_action: (message: string) => void
}

/**
 * Render the compact integration card shown beside the hero.
 *
 * @param props Integration fixture, state, and action callback.
 * @returns A reference-matched integration card.
 */
export function IntegrationCard({ snapshot, state, on_action }: integration_card_props) {
  const title_id = 'integration-card-title'

  if (state === 'loading') {
    return (
      <section aria-labelledby={title_id} className="dashboard_card integration_card is_loading" data-testid="card-integration">
        <h2 className="sr_only" id={title_id}>Integration loading</h2>
        <CardSkeleton lines={4} />
      </section>
    )
  }

  if (state === 'empty') {
    return (
      <section aria-labelledby={title_id} className="dashboard_card integration_card" data-testid="card-integration">
        <h2 className="sr_only" id={title_id}>Connect an integration</h2>
        <CardEmptyState action={{ label: 'View integrations', on_click: () => on_action('Integrations opened.') }} message="Connect a service to unlock automated workflows." />
      </section>
    )
  }

  return (
    <section aria-labelledby={title_id} className={`dashboard_card integration_card ${state === 'degraded' ? 'is_degraded' : ''}`.trim()} data-testid="card-integration">
      <div className="integration_topline">
        <span className="integration_icon"><IconGlyph name={snapshot.icon} size={17} /></span>
        <span className={`integration_status ${state === 'degraded' ? 'integration_status_warn' : ''}`.trim()}>{state === 'degraded' ? 'Needs attention' : 'Not connected'}</span>
      </div>
      <h2 id={title_id}>{snapshot.title}</h2>
      <p className="integration_description">{snapshot.description}</p>
      <button className="integration_action" onClick={() => on_action(`${snapshot.provider} connection started.`)} type="button">
        <span>{state === 'degraded' ? 'Review' : snapshot.action}</span>
        <IconGlyph name="link" size={13} />
      </button>
    </section>
  )
}
