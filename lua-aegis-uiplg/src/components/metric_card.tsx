import type { fixture_state, metric_snapshot } from '../playground.models'
import { CardEmptyState, CardSkeleton } from './dashboard_card'
import { IconGlyph } from './icon_glyph'
import { Sparkline } from './sparkline'

interface metric_card_props {
  snapshot: metric_snapshot
  state: fixture_state
  on_action: (message: string) => void
}

/**
 * Render one of the three compact trend cards from the reference composition.
 *
 * @param props Metric fixture, state, and action callback.
 * @returns A compact trend card with an area sparkline.
 */
export function MetricCard({ snapshot, state, on_action }: metric_card_props) {
  const title_id = `metric-${snapshot.id}-title`

  if (state === 'loading') {
    return (
      <section aria-labelledby={title_id} className={`dashboard_card metric_card metric_card_${snapshot.tone} is_loading`.trim()} data-testid={`card-metric-${snapshot.id}`}>
        <h2 className="sr_only" id={title_id}>{snapshot.label} loading</h2>
        <CardSkeleton lines={3} />
      </section>
    )
  }

  if (state === 'empty') {
    return (
      <section aria-labelledby={title_id} className={`dashboard_card metric_card metric_card_${snapshot.tone}`.trim()} data-testid={`card-metric-${snapshot.id}`}>
        <h2 className="sr_only" id={title_id}>{snapshot.label}</h2>
        <CardEmptyState message="No activity has been recorded yet." />
      </section>
    )
  }

  return (
    <section aria-labelledby={title_id} className={`dashboard_card metric_card metric_card_${snapshot.tone} ${state === 'degraded' ? 'is_degraded' : ''}`.trim()} data-testid={`card-metric-${snapshot.id}`}>
      <header className="metric_card_header">
        <span className={`metric_icon metric_icon_${snapshot.tone}`}><IconGlyph name={snapshot.icon} size={16} /></span>
        <button className="card_action" onClick={() => on_action(`${snapshot.label} details opened.`)} type="button">Open <IconGlyph name="link" size={12} /></button>
      </header>
      <div className="metric_label_row">
        <h2 id={title_id}>{snapshot.label}</h2>
        <span aria-hidden="true" className={`metric_tone_dot metric_tone_dot_${snapshot.tone}`} />
        <span className="metric_period">{snapshot.period}</span>
      </div>
      {state === 'degraded' ? <span className="metric_delayed">Some data delayed</span> : null}
      <Sparkline label={`${snapshot.label} trend`} points={snapshot.points} tone={snapshot.tone} />
      <p className="metric_footer_copy">{snapshot.footer_label}</p>
    </section>
  )
}
