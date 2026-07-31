'use client'

// - shared hook surfacing a single "Script's Analytics" sub-item under "Projects" while the user is ON - \\
// - /scripts/[script_uuid]/analytics. mirrors useVersionsSubNav: the tab is NOT a permanent sidebar     - \\
// - entry — it is opened from a script's Manage tab and only shows while that view is on screen.        - \\

import { usePathname } from 'next/navigation'

// - /scripts/<uuid>/analytics, with or without a trailing query. - \\
const __analytics_route = /^\/scripts\/[^/]+\/analytics(?:\/|$)/

export interface scripts_sub_nav {
  label: string
  href : string
}

/**
 * @description detect the /scripts/analytics route and expose it as a single parented sidebar sub-item
 *   under Projects. the href is the current path, so the row points at the script already on screen
 *   instead of resetting to another one. returns null everywhere else — the Projects row keeps its
 *   plain active state on the project list itself.
 * @returns {scripts_sub_nav | null}
 */
export function useScriptsSubNav(): scripts_sub_nav | null {

  const pathname = usePathname()
  if (!__analytics_route.test(pathname)) return null

  // - same wording as the page heading, so the sidebar row and the view never read differently. - \\
  return { label: "Script's Analytics", href: pathname }

}
