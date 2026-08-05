import type { dashboard_snapshot, fixture_state } from '../playground.models'
import { CardEmptyState, CardSkeleton } from './dashboard_card'

interface activity_card_props {
  snapshot: dashboard_snapshot
  on_action: (message: string) => void
}

const __intensity_label = (value: number) => {
  if (value === 0) return 'No activity'
  if (value === 1) return 'Low activity'
  if (value === 2) return 'Medium activity'
  if (value === 3) return 'High activity'
  return 'Very high activity'
}

/**
 * Render the compact execution activity graph from the reference.
 *
 * @param props Dashboard snapshot and action callback.
 * @returns A Lua Aegis execution activity card.
 */
export function ActivityCard({ snapshot, on_action }: activity_card_props) {
  const state: fixture_state = snapshot.state
  const title_id = 'activity-card-title'
  const months = ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']

  return (
    <section aria-labelledby={title_id} className="dashboard_card activity_card" data-testid="card-activity">
      <header className="activity_card_header">
        <div>
          <h2 id={title_id}>{snapshot.activity.title}</h2>
          <p>{snapshot.activity.description}</p>
        </div>
        <button className="activity_change_button" onClick={() => on_action('Activity range selector opened.')} type="button">Change</button>
      </header>
      {state === 'loading' ? <CardSkeleton lines={4} /> : null}
      {state === 'empty' ? <CardEmptyState action={{ label: 'Create project', on_click: () => on_action('Project creation opened.') }} message="Execution history will appear after the first protected run." /> : null}
      {state === 'default' || state === 'degraded' ? (
        <>
          <div aria-hidden="true" className="activity_months">{months.map((month) => <span key={month}>{month}</span>)}</div>
          <div aria-label={`${snapshot.activity.total}. ${snapshot.activity.subtitle}.`} className="activity_grid" role="img">
            {snapshot.activity.cells.map((value, index) => <span aria-hidden="true" className={`activity_cell activity_cell_${value}`} key={`${value}-${index}`} title={__intensity_label(value)} />)}
          </div>
          <div className="activity_footer"><span>{snapshot.activity.total} in the last year</span><div className="activity_legend"><span>Less</span><div className="activity_legend_cells" aria-hidden="true">{[0, 1, 2, 3, 4].map((value) => <span className={`activity_cell activity_cell_${value}`} key={value} />)}</div><span>More</span></div></div>
          <p className="activity_accessible_summary">Activity intensity is shown from no activity to very high activity across the last year.</p>
        </>
      ) : null}
    </section>
  )
}
