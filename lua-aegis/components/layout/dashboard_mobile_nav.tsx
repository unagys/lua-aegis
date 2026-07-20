'use client'

// - injects dashboard nav items into topbar mobile drawer - \\
import { useMemo }         from 'react'
import { useRouter }       from 'next/navigation'
import { usePathname }     from 'next/navigation'
import { useTopbarConfig } from '@/components/layout/topbar'
import { __nav_items }     from '@/lib/nav_items'
import { useWorkspace }    from '@/components/layout/workspace_provider'

/**
 * @description mounts in dashboard layout — feeds sidebar nav into topbar mobile drawer
 * @returns {null}
 */
export function DashboardMobileNav() {
  const router   = useRouter()
  const pathname = usePathname()
  const { permission_ready, can } = useWorkspace()

  // - the project list (/project) still uses the topbar bottom-sheet; the editor (/project/[uuid]) - \\
  // - now sits on the dashboard push-drawer path and surfaces its tabs via useProjectSubNav.        - \\
  const is_project_list = pathname === '/project'

  const mobile_items = useMemo(() => {
    if (is_project_list) return undefined
    return __nav_items.filter(item => !item.permission || !permission_ready || can(item.permission)).map(item => ({
      id       : item.href,
      label    : item.label,
      icon     : item.icon(item.exact ? pathname === item.href : pathname.startsWith(item.href)),
      is_active: item.exact ? pathname === item.href : pathname.startsWith(item.href),
      on_click : () => router.push(item.href),
    }))
  }, [permission_ready, can, is_project_list, pathname, router])

  // - re-sync whenever pathname changes so active state stays correct - \\
  useTopbarConfig(mobile_items, 'Menu', [mobile_items])

  return null
}
