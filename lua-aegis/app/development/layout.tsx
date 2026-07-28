import { notFound }     from 'next/navigation'
import { DevDocsShell } from './_shared/docs-shell'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

/**
 * @description docs-shell wrapper for the internal /development route group. SSR-side 404 gate
 *   keeps the entire group hidden in production. The shell renders a sidebar nav + main pane;
 *   /development/all opts out of the shell so the merged-flow canvas owns the viewport.
 * @param children - nested route content (each subsystem page)
 * @returns the rendered shell wrapping children, or triggers a 404 in production
 */
export default function DevelopmentLayout({ children }: { children: React.ReactNode }) {

  // - hide the entire dev route group outside of local dev — test / staging / prod all 404 - \\
  // - hanya NODE_ENV=development yang lolos · positive-allowlist, ga reliant on negative form - \\
  if (process.env.NODE_ENV !== 'development') {
    notFound()
  }

  return <DevDocsShell>{children}</DevDocsShell>

}
