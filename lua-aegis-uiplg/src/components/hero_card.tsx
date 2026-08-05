import type { hero_snapshot, fixture_state } from '../playground.models'
import { CardEmptyState, CardSkeleton } from './dashboard_card'
import { IconGlyph } from './icon_glyph'

interface hero_card_props {
  snapshot: hero_snapshot
  state: fixture_state
  on_action: (message: string) => void
}

/**
 * Render the visual anchor card for the workspace overview.
 *
 * @param props Hero fixture, state, and action callback.
 * @returns A reference-matched hero card.
 */
export function HeroCard({ snapshot, state, on_action }: hero_card_props) {
  const title_id = 'hero-card-title'

  if (state === 'loading') {
    return (
      <section aria-labelledby={title_id} className="dashboard_card hero_card is_loading" data-testid="card-hero">
        <h2 className="sr_only" id={title_id}>Workspace hero loading</h2>
        <CardSkeleton lines={4} />
      </section>
    )
  }

  if (state === 'empty') {
    return (
      <section aria-labelledby={title_id} className="dashboard_card hero_card hero_card_empty" data-testid="card-hero">
        <div className="hero_empty_visual" aria-hidden="true"><IconGlyph name="widget" size={32} /></div>
        <div className="hero_empty_content">
          <span className="card_eyebrow">Lua Aegis workspace</span>
          <h2 id={title_id}>Your workspace is ready.</h2>
          <CardEmptyState action={{ label: 'Create project', on_click: () => on_action('Project creation opened.') }} message="Create your first protected project to see activity here." />
        </div>
      </section>
    )
  }

  return (
    <section aria-labelledby={title_id} className={`dashboard_card hero_card ${state === 'degraded' ? 'is_degraded' : ''}`.trim()} data-testid="card-hero">
      <div aria-hidden="true" className="hero_visual" />
      <div className="hero_content">
        <div className="hero_copy">
          <h2 id={title_id}>{snapshot.title}</h2>
          <p>{snapshot.description}</p>
        </div>
        {state === 'degraded' ? <span className="state_pill state_pill_warn">Some data delayed</span> : null}
      </div>
      <button className="hero_cta" onClick={() => on_action(`${snapshot.primary_action} opened.`)} type="button">
        {snapshot.primary_action}
        <IconGlyph name="link" size={15} />
      </button>
    </section>
  )
}
