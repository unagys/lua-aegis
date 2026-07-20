'use client'

// - overview dashboard CONTAINER — data-layer only. owns session + all fetches (account details + - \\
// - 60s poll, announcements + liveness pings, roblox game thumbnails) and feeds the raw data into  - \\
// - <DashboardOverview/>, the shared presentational view (components/dashboard/dashboard_overview).  - \\
// - the same view is reused by the marketing hero preview with mock data — keep ALL rendering there. - \\
import { useState, useEffect }          from 'react'
import { useRouter }                    from 'next/navigation'
import { DashboardOverview }            from '@/components/dashboard/dashboard_overview'
import { useSession }                    from '@/components/layout/layout_components'
import { useWorkspace }                  from '@/components/layout/workspace_provider'
import { workspace_home_path }           from '@/lib/workspace_permissions'
import type { analytics_overview_response,
              account_project,
              account_details_response,
              announcement_item,
              announcement_response }    from '@/models'

/**
 * @description overview page container — fetches analytics + projects + announcements + game icons
 *   and renders the shared <DashboardOverview/> view. holds no rendering logic itself.
 * @returns {JSX.Element}
 */
export default function DashboardPage() {

  const [overview,      set_overview]      = useState<analytics_overview_response | null>(null)
  const [projects,      set_projects]      = useState<account_project[]>([])
  const [loading,       set_loading]       = useState(true)
  const [game_icons,    set_game_icons]    = useState<Record<string, string>>({})
  const [announcements, set_announcements] = useState<announcement_item[]>([])

  const router     = useRouter()
  const { user }   = useSession()
  const { active } = useWorkspace()

  useEffect(() => {
    if (!active) return
    const target = workspace_home_path(active.is_owner, active.permissions)
    if (target !== '/dashboard') router.replace(target)
  }, [active, router])

  // - single effect: initial fetch + 60s poll. AbortController cancels in-flight on unmount/StrictMode rerun, - \\
  // - so only one /details request actually completes per mount cycle - \\
  useEffect(() => {
    if (!user?.sub) return

    const controller = new AbortController()
    let   is_initial = true

    const __fetch = () => {
      fetch(`/api/v3/accounts/${user.sub}/details`, { signal: controller.signal })
        .then(r => r.json())
        .then((env: { success: boolean; data: account_details_response }) => {
          if (controller.signal.aborted) return
          if (env.success && env.data) {
            set_overview(env.data.analytics)
            set_projects(env.data.projects)
          }
        })
        .catch(err => { if (err?.name !== 'AbortError') console.error(err) })
        .finally(() => {
          if (is_initial && !controller.signal.aborted) {
            set_loading(false)
            is_initial = false
          }
        })
    }

    __fetch()
    const __id = setInterval(__fetch, 60_000)

    return () => {
      controller.abort()
      clearInterval(__id)
    }
  }, [user?.sub])

  // - dashboard-mount system probes: announcement (banners) + 2 jokey liveness pings. fired once - \\
  // - per mount; aborts on unmount so StrictMode reruns don't double-fire in dev.                - \\
  useEffect(() => {
    if (!user?.sub) return

    const __ctrl = new AbortController()

    fetch('/api/v3/system/announcement', { signal: __ctrl.signal })
      .then(r => r.json())
      .then((env: { success: boolean; data: announcement_response }) => {
        if (__ctrl.signal.aborted) return
        if (env.success && env.data && Array.isArray(env.data.list)) set_announcements(env.data.list)
      })
      .catch(err => { if (err?.name !== 'AbortError') console.error('[announcement]', err) })

    fetch('/api/v3/system/guatakutdidarderdorjir', { signal: __ctrl.signal })
      .then(r => r.json())
      .then(res => { if (!__ctrl.signal.aborted) console.log('[ - SYS PROBE - ]', res) })
      .catch(err => { if (err?.name !== 'AbortError') console.error('[guatakut]', err) })

    fetch('/api/v3/system/checkmasiidupapakaga', { signal: __ctrl.signal })
      .then(r => r.json())
      .then(res => { if (!__ctrl.signal.aborted) console.log('[ - SYS HEALTH - ]', res) })
      .catch(err => { if (err?.name !== 'AbortError') console.error('[checkidup]', err) })

    return () => __ctrl.abort()
  }, [user?.sub])

  // - fetch roblox game thumbnails once top_games are available - \\
  const top_games = overview?.top_games ?? []
  useEffect(() => {
    if (!top_games.length) return
    const pids = top_games.map(g => String(g.pid)).join(',')
    fetch(`/api/v3/roblox/thumbnails?pids=${pids}`)
      .then(r => r.json())
      .then((env: { success: boolean; data?: { thumbnails?: Record<string, string> } }) => {
        if (env.success && env.data?.thumbnails) set_game_icons(env.data.thumbnails)
      })
      .catch(() => {})
  }, [top_games.length])

  return (
    <DashboardOverview
      overview      ={overview}
      projects      ={projects}
      announcements ={announcements}
      game_icons    ={game_icons}
      loading       ={loading}
    />
  )

}
