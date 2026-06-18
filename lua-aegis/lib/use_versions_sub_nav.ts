'use client'

// - shared hook surfacing a single "Version History" sub-item under "Projects" when the user is on a - \\
// - /versions/[project_uuid]/[script_uuid] page. mirrors useManageGuildLink (one parented child, no   - \\
// - fetch) so the sidebar + mobile drawer expand Projects and mark the version-history view active.   - \\

import { usePathname } from 'next/navigation'

export interface versions_sub_nav {
  project_uuid: string
  script_uuid : string
  href        : string
}

/**
 * @description detect the /versions/[project_uuid]/[script_uuid] route and expose it as a single
 *   parented sidebar sub-item under Projects. returns null off-route.
 * @returns {versions_sub_nav | null}
 */
export function useVersionsSubNav(): versions_sub_nav | null {

  const pathname = usePathname()
  const match    = pathname.match(/^\/versions\/([^/]+)\/([^/?]+)/)
  if (!match) return null

  return {
    project_uuid: match[1],
    script_uuid : match[2],
    href        : `/versions/${match[1]}/${match[2]}`,
  }

}
