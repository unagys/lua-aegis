'use client'

// - shared hook surfacing the project tabs as sidebar sub-items under "Scripts" when the user is on  - \\
// - /project/[uuid]. parallels useManageGuildLink: lazy name lookup with a module-level cache so the   - \\
// - sidebar and the page itself don't refetch.                                                          - \\

import { useEffect, useState }              from 'react'
import { usePathname, useSearchParams }     from 'next/navigation'

export type project_tab = 'project_config' | 'script_config' | 'webhooks' | 'halo_functions'

// - halo_functions stays in the type + labels map (page.tsx still handles its case, route still resolves) - \\
// - but it's omitted from __valid_tabs so the sidebar doesn't render it. TODO: re-add once the feature   - \\
// - is ready to ship.                                                                                     - \\
const __valid_tabs: project_tab[] = ['project_config', 'script_config', 'webhooks']
const __default_tab: project_tab  = 'project_config'

const __tab_labels: Record<project_tab, string> = {
  project_config: 'Project',
  script_config : 'Project Config',
  webhooks      : 'Webhooks',
  halo_functions: 'Halo Functions',
}

export interface project_sub_nav_tab {
  id   : project_tab
  label: string
  href : string
}

export interface project_sub_nav {
  uuid      : string
  name      : string | null      // - null while loading or if the project lookup failed - \\
  active_tab: project_tab
  tabs      : project_sub_nav_tab[]
}

const __project_name_cache = new Map<string, string>()

/**
 * @description detect when the route is /project/[uuid] and expose the project tabs as sidebar sub-
 *   items. tabs are paramaterized via ?tab=<section>; the page reads the same param so deep links and
 *   sidebar clicks both land on the right section.
 * @returns {project_sub_nav | null} descriptor when on a project page, null elsewhere.
 */
export function useProjectSubNav(): project_sub_nav | null {

  const pathname     = usePathname()
  const search_params = useSearchParams()
  // - extract uuid + optional section segment from /project/[uuid](/[section])? - \\
  const match    = pathname.match(/^\/project\/([^/]+)(?:\/([^/?]+))?/)
  const uuid     = match ? match[1] : null
  const section  = match && match[2] ? match[2] : null

  const [name, set_name] = useState<string | null>(
    uuid ? __project_name_cache.get(uuid) ?? null : null,
  )

  useEffect(() => {
    if (!uuid) { set_name(null); return }

    const cached = __project_name_cache.get(uuid)
    if (cached) { set_name(cached); return }

    let cancelled = false
    fetch(`/api/v3/projects/${uuid}`, { credentials: 'include' })
      .then(r => r.json())
      .then(json => {
        if (cancelled) return
        const n = json?.data?.project?.name as string | undefined
        if (n) {
          __project_name_cache.set(uuid, n)
          set_name(n)
        }
      })
      .catch(() => null)

    return () => { cancelled = true }
  }, [uuid])

  // - /project (no uuid) → create page. surface the SAME tab set as the edit-mode flow so the inner   - \\
  // - sidebar in the create page can be removed entirely. tab state lives in the `?tab=` query param,  - \\
  // - which is what the page reads via useSearchParams — clicking a sub-item in the dashboard sidebar   - \\
  // - just pushes a new query and the page re-renders the right section.                                - \\
  if (pathname === '/project') {
    const __qs_tab     = search_params?.get('tab')
    const __active_tab = (__qs_tab && (__valid_tabs as string[]).includes(__qs_tab))
      ? (__qs_tab as project_tab)
      : __default_tab
    return {
      uuid      : '',
      name      : null,
      active_tab: __active_tab,
      tabs      : __valid_tabs.map(id => ({
        id,
        label: __tab_labels[id],
        href : id === __default_tab ? '/project' : `/project?tab=${id}`,
      })),
    }
  }

  if (!uuid) return null

  const active_tab = (section && (__valid_tabs as string[]).includes(section))
    ? (section as project_tab)
    : __default_tab

  const tabs: project_sub_nav_tab[] = __valid_tabs.map(id => ({
    id,
    label: __tab_labels[id],
    href : `/project/${uuid}/${id}`,
  }))

  return { uuid, name, active_tab, tabs }

}
