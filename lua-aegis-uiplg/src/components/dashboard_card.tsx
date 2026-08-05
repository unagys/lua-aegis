import type { ReactNode } from 'react'

import { AltArrowRight } from '@solar-icons/react'

import type { icon_name } from '../playground.models'
import { IconGlyph } from './icon_glyph'

interface card_action {
  label: string
  on_click: () => void
  icon?: icon_name
}

interface dashboard_card_props {
  id: string
  eyebrow?: string
  title: string
  description?: string
  action?: card_action
  children: ReactNode
  class_name?: string
}

/**
 * Provide the shared surface, heading, and action treatment for dashboard cards.
 *
 * @param props Card identity, optional metadata, action, and content.
 * @returns A semantic dashboard section.
 */
export function DashboardCard({
  id,
  eyebrow,
  title,
  description,
  action,
  children,
  class_name = '',
}: dashboard_card_props) {
  const title_id = `${id}-title`

  return (
    <section
      aria-labelledby={title_id}
      className={`dashboard_card ${class_name}`.trim()}
      data-testid={`card-${id}`}
    >
      <header className="card_header">
        <div className="card_heading">
          {eyebrow ? <span className="card_eyebrow">{eyebrow}</span> : null}
          <h2 id={title_id}>{title}</h2>
          {description ? <p>{description}</p> : null}
        </div>
        {action ? (
          <button className="card_action" onClick={action.on_click} type="button">
            <span>{action.label}</span>
            {action.icon ? <IconGlyph name={action.icon} size={15} /> : <AltArrowRight aria-hidden="true" focusable="false" size={16} weight="Linear" />}
          </button>
        ) : null}
      </header>
      {children}
    </section>
  )
}

/**
 * Render a stable loading placeholder for a dashboard card.
 *
 * @param props Number of placeholder lines to render.
 * @returns A loading status region.
 */
export function CardSkeleton({ lines = 2 }: { lines?: number }) {
  return (
    <div aria-label="Loading" className="card_skeleton" role="status">
      {Array.from({ length: lines }, (_, index) => (
        <span className={`skeleton_line skeleton_line_${index + 1}`} key={index} />
      ))}
    </div>
  )
}

/**
 * Render an empty-state message with an optional recovery action.
 *
 * @param props Empty-state copy and optional action.
 * @returns A card empty state.
 */
export function CardEmptyState({ action, message }: { action?: card_action; message: string }) {
  return (
    <div className="card_empty_state">
      <span className="empty_state_mark" aria-hidden="true">
        <IconGlyph name="database" size={18} />
      </span>
      <p>{message}</p>
      {action ? (
        <button className="text_action" onClick={action.on_click} type="button">
          {action.label}
          <AltArrowRight aria-hidden="true" focusable="false" size={15} weight="Linear" />
        </button>
      ) : null}
    </div>
  )
}
