'use client'

// - surfaces the Rewards sections (Ad Rewards + Invite Rewards) as sidebar sub-items under "Rewards" - \\
// - when on /rewards*. parallels useStorefrontSubNav — sidebar.tsx (via useResolvedNav) expands parent. - \\

import { usePathname } from 'next/navigation'

export type rewards_tab = 'ad' | 'invite'

export interface rewards_sub_nav_tab {
  id   : rewards_tab
  label: string
  href : string
}

export interface rewards_sub_nav {
  active_tab: rewards_tab
  tabs      : rewards_sub_nav_tab[]
}

// - 'ad' maps to the /rewards root (existing page); 'invite' to the new /rewards/invite sub-route. - \\
const __tabs: rewards_sub_nav_tab[] = [
  { id: 'ad',     label: 'Ad Rewards',     href: '/rewards'        },
  { id: 'invite', label: 'Invite Rewards', href: '/rewards/invite' },
]

/**
 * @description detect /rewards[/invite] and expose Ad/Invite sections as sidebar sub-items.
 *   defaults to 'ad' at the /rewards root.
 * @returns {rewards_sub_nav | null}
 */
export function useRewardsSubNav(): rewards_sub_nav | null {

  const pathname = usePathname()
  if (!pathname.startsWith('/rewards')) return null

  const active_tab: rewards_tab = pathname.startsWith('/rewards/invite') ? 'invite' : 'ad'

  return { active_tab, tabs: __tabs }

}
