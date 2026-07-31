'use client'

// - single source of truth for parented sidebar behaviour. desktop sidebar + mobile drawer both call - \\
// - useResolvedNav() and get the same "is this a parent? are its children expanded? which child is    - \\
// - active?" answers — so adding a new parented item is a one-place edit instead of two.              - \\
// -                                                                                                    - \\
// - ADDING A NEW PARENTED NAV ITEM                                                                     - \\
// -   1. add an entry to __nav_items in lib/nav_items.tsx (label + icon + href).                       - \\
// -   2. write a hook that returns null off-route and a list of children on-route (mirror               - \\
// -      useManageGuildLink / useProjectSubNav / useSettingsSubNav).                                    - \\
// -   3. add one entry to the __parent_registry below: parent_href + a resolver that turns the hook's   - \\
// -      return value into resolved_sub_item[].                                                          - \\
// - both desktop sidebar and mobile drawer pick it up automatically — no row code changes needed.        - \\

import { usePathname }         from 'next/navigation'
import { useManageGuildLink }  from '@/lib/use_manage_guild_link'
import { useProjectSubNav }    from '@/lib/use_project_sub_nav'
import { useRewardsSubNav }    from '@/lib/use_rewards_sub_nav'
import { useScriptsSubNav }    from '@/lib/use_scripts_sub_nav'
import { useSettingsSubNav }   from '@/lib/use_settings_sub_nav'
import { useStorefrontSubNav } from '@/lib/use_storefront_sub_nav'
import { useVersionsSubNav }   from '@/lib/use_versions_sub_nav'

export interface resolved_sub_item {
  id    : string
  label : string
  href  : string
  active: boolean
}

export interface resolved_nav {
  pathname : string
  /** - true when an item.href has expanded children (its own active state should yield to a child). - */
  is_parent: (href: string) => boolean
  /** - resolved children for a parent_href, or null when the parent is collapsed / not on its route. - */
  sub_items: (parent_href: string) => resolved_sub_item[] | null
  /** - active-state for any nav row: parents that yield to a child return false; otherwise exact /     - */
  /** - startsWith semantics depending on item.exact.                                                    - */
  is_active: (item: { href: string; exact?: boolean }) => boolean
}

/**
 * @description central nav-resolver. hooks all parent sub-nav sources at the top (so the rules of
 *   hooks are respected) and exposes a uniform query API to consuming surfaces.
 * @returns {resolved_nav}
 */
export function useResolvedNav(): resolved_nav {

  const pathname     = usePathname()
  const manage_guild    = useManageGuildLink()
  const project_nav     = useProjectSubNav()
  const rewards_nav     = useRewardsSubNav()
  const scripts_nav     = useScriptsSubNav()
  const settings_nav    = useSettingsSubNav()
  const storefront_nav  = useStorefrontSubNav()
  const versions_nav    = useVersionsSubNav()

  // - PARENT REGISTRY — one entry per parented nav item. parent_href matches the nav_items entry that  - \\
  // - should expand; value is the resolved children (or null when this parent is not on-route).         - \\
  const registry: Record<string, resolved_sub_item[] | null> = {

    '/integrations/discord': manage_guild
      ? [{
          id    : 'manage-guild',
          label : `Manage ${manage_guild.guild_name ?? '…'}`,
          href  : manage_guild.href,
          active: pathname === manage_guild.href,
        }]
      : null,

    // - Projects parent expands into the project-editor tabs (/project/*), or a single child while a - \\
    // - script-scoped view is open: Version History (/versions/[p]/[s]) or Script Analytics. neither  - \\
    // - is a permanent sidebar row — both are opened from a script and only show while on-screen.     - \\
    '/scripts': project_nav
      ? project_nav.tabs.map(t => ({
          id    : t.id,
          label : t.label,
          href  : t.href,
          active: t.id === project_nav.active_tab,
        }))
      : versions_nav
        ? [{
            id    : 'version-history',
            label : 'Version History',
            href  : versions_nav.href,
            active: pathname === versions_nav.href,
          }]
        : scripts_nav
          ? [{
              id    : 'script-analytics',
              label : scripts_nav.label,
              href  : scripts_nav.href,
              active: pathname.startsWith(scripts_nav.href),
            }]
          : null,

    '/settings/profile': settings_nav
      ? settings_nav.tabs.map(t => ({
          id    : t.id,
          label : t.label,
          href  : t.href,
          active: t.id === settings_nav.active_tab,
        }))
      : null,

    '/rewards': rewards_nav
      ? rewards_nav.tabs.map(t => ({
          id    : t.id,
          label : t.label,
          href  : t.href,
          active: t.id === rewards_nav.active_tab,
        }))
      : null,

    '/marketplace/storefront': storefront_nav
      ? storefront_nav.tabs.map(t => ({
          id    : t.id,
          label : t.label,
          href  : t.href,
          active: t.id === storefront_nav.active_tab,
        }))
      : null,

  }

  const is_parent = (href: string) => registry[href] != null
  const sub_items = (parent_href: string) => registry[parent_href] ?? null
  const is_active = (item: { href: string; exact?: boolean }) => {
    if (is_parent(item.href)) return false
    return item.exact ? pathname === item.href : pathname.startsWith(item.href)
  }

  return { pathname, is_parent, sub_items, is_active }

}
