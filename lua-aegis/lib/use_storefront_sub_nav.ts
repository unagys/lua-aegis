'use client'

// - surfaces the Storefront sections as sidebar sub-items under "Storefront" when on /marketplace/     - \\
// - storefront/*. parallels useSettingsSubNav — sidebar.tsx (via useResolvedNav) expands the parent.    - \\

import { usePathname } from 'next/navigation'

export type storefront_tab = 'branding' | 'payments' | 'legal'

const __valid_tabs: storefront_tab[] = ['branding', 'payments', 'legal']
const __default_tab: storefront_tab  = 'branding'

const __tab_labels: Record<storefront_tab, string> = {
  branding: 'Branding',
  payments: 'Payment methods',
  legal   : 'Legal',
}

export interface storefront_sub_nav_tab {
  id   : storefront_tab
  label: string
  href : string
}

export interface storefront_sub_nav {
  active_tab: storefront_tab
  tabs      : storefront_sub_nav_tab[]
}

/**
 * @description detect /marketplace/storefront/<tab> and expose the sections as sidebar sub-items.
 *   defaults to 'branding' at the /marketplace/storefront root.
 * @returns {storefront_sub_nav | null}
 */
export function useStorefrontSubNav(): storefront_sub_nav | null {

  const pathname = usePathname()
  if (!pathname.startsWith('/marketplace/storefront')) return null

  const match   = pathname.match(/^\/marketplace\/storefront(?:\/([^/?]+))?/)
  const section = match && match[1] ? match[1] : null

  const active_tab: storefront_tab = (section && (__valid_tabs as string[]).includes(section))
    ? (section as storefront_tab)
    : __default_tab

  const tabs: storefront_sub_nav_tab[] = __valid_tabs.map(id => ({
    id,
    label: __tab_labels[id],
    href : `/marketplace/storefront/${id}`,
  }))

  return { active_tab, tabs }

}
