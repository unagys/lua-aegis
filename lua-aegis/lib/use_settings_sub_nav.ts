'use client'

// - shared hook surfacing the settings tabs as sidebar sub-items under "Settings" when the user is on - \\
// - /settings/*. parallels useProjectSubNav and useManageGuildLink — sidebar.tsx reads this and expands - \\
// - the Settings parent into the 5 settings sub-pages.                                                   - \\

import { usePathname } from 'next/navigation'

export type settings_tab = 'profile' | 'billing' | 'referral' | 'api_tokens' | 'theme'

const __valid_tabs: settings_tab[] = ['profile', 'billing', 'referral', 'api_tokens', 'theme']
const __default_tab: settings_tab  = 'profile'

const __tab_labels: Record<settings_tab, string> = {
  profile     : 'Profile',
  billing     : 'Billing',
  referral    : 'Referral',
  api_tokens  : 'API tokens',
  theme       : 'Theme',
}

export interface settings_sub_nav_tab {
  id   : settings_tab
  label: string
  href : string
}

export interface settings_sub_nav {
  active_tab: settings_tab
  tabs      : settings_sub_nav_tab[]
}

/**
 * @description detect when the route is /settings/<section> and expose the settings tabs as sidebar
 *   sub-items. matches the slug from the path; defaults to 'profile' on /settings root.
 * @returns {settings_sub_nav | null} descriptor when on a settings page, null elsewhere.
 */
export function useSettingsSubNav(): settings_sub_nav | null {

  const pathname = usePathname()
  if (!pathname.startsWith('/settings')) return null

  const match    = pathname.match(/^\/settings(?:\/([^/?]+))?/)
  const section  = match && match[1] ? match[1] : null

  const active_tab: settings_tab = (section && (__valid_tabs as string[]).includes(section))
    ? (section as settings_tab)
    : __default_tab

  const tabs: settings_sub_nav_tab[] = __valid_tabs.map(id => ({
    id,
    label: __tab_labels[id],
    href : `/settings/${id}`,
  }))

  return { active_tab, tabs }

}
