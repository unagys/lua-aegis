'use client'

// - Analytics for one script — CONTAINER behind /scripts/[script_uuid]/analytics. owns both fetches     - \\
// - (project/script list from /accounts/details to resolve the script's project, the analytics payload   - \\
// - from the project endpoint) and feeds the presentational <ScriptAnalyticsOverview/>. the script       - \\
// - identity lives in the PATH; only the window (`?days=`) and the dev fixture switch (`?demo=1`) are    - \\
// - query params.                                                                                        - \\
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams }        from 'next/navigation'
import { Button }                            from '@hui-component/button'
import { Card }                              from '@hui-component/card'
import { Skeleton }                          from '@hui-component/skeleton'
import { DocumentText, Lock }                from '@solar-icons/react'
import { useSession }                        from '@/components/layout/layout_components'
import { useWorkspace }                      from '@/components/layout/workspace_provider'
import { ScriptAnalyticsOverview }           from '@/components/dashboard/script_analytics_overview'
import type { script_analytics_range }       from '@/components/dashboard/script_analytics_overview'
import type { account_details_response,
              account_project,
              script_analytics_response }    from '@/models'
import { demo_script_analytics }             from './_demo_fixture'

export interface script_analytics_container_props {
  // - uuid from the route segment. an id the account does not own resolves to nothing and renders the - \\
  // - not-found card rather than quietly charting a different script.                                 - \\
  script_uuid: string
}

// - one selectable script, flattened across the account's projects. - \\
interface __script_option {
  project_uuid: string
  project_name: string
  script_uuid : string
  script_name : string
}

/**
 * @description flatten the account's projects into the picker's option list, preserving project order.
 * @param {account_project[]} projects
 * @returns {__script_option[]}
 */
function to_options(projects: account_project[]): __script_option[] {

  return projects.flatMap(project => project.scripts.map(script => ({
    project_uuid: project.uuid,
    project_name: project.name,
    script_uuid : script.uuid,
    script_name : script.name,
  })))

}

/**
 * @description resolve the script from the route, then render the overview-styled dashboard for it.
 * @param {script_analytics_container_props} props
 * @returns {JSX.Element}
 */
export function ScriptAnalyticsContainer({ script_uuid }: script_analytics_container_props) {

  const router        = useRouter()
  const search_params = useSearchParams()
  const { user }      = useSession()
  const { can }       = useWorkspace()

  const [options,   set_options]   = useState<__script_option[]>([])
  const [list_ready, set_list_ready] = useState(false)

  const [cache,   set_cache]   = useState<Record<string, script_analytics_response>>({})
  const [loading, set_loading] = useState(false)
  const [failed,  set_failed]  = useState(false)
  const abort                  = useRef<AbortController | null>(null)

  const can_view_analytics = can('analytics_view')
  // - window comes from the URL (`?days=30`), not from an on-page control: this view is opened per - \\
  // - script from its Manage tab, so the header stays a plain title.                               - \\
  const range: script_analytics_range = search_params?.get('days') === '30' ? 30 : 7
  // - `?demo=1` renders the populated state from a local fixture. dev builds only: production must - \\
  // - never show numbers that did not come from real telemetry.                                    - \\
  const __demo = process.env.NODE_ENV !== 'production' && search_params?.get('demo') === '1'

  // - project + script list. same payload the Projects tab already loads, so this is a cache hit there. - \\
  useEffect(() => {

    if (!user?.sub || !can_view_analytics) return

    const __ctrl = new AbortController()

    fetch(`/api/v3/accounts/${user.sub}/details`, { signal: __ctrl.signal })
      .then(r => r.json())
      .then((env: { success: boolean; data?: account_details_response }) => {
        if (__ctrl.signal.aborted) return
        set_options(env.success && env.data ? to_options(env.data.projects) : [])
      })
      .catch(err => { if (err?.name !== 'AbortError') set_options([]) })
      .finally(() => { if (!__ctrl.signal.aborted) set_list_ready(true) })

    return () => __ctrl.abort()

  }, [user?.sub, can_view_analytics])

  // - the routed script, resolved against what this workspace actually owns. - \\
  const selected = useMemo(
    () => options.find(option => option.script_uuid === script_uuid) ?? null,
    [options, script_uuid],
  )

  // - split out so the effect below depends on the ids and on "is it already cached", never on the - \\
  // - whole cache object (which would re-run the effect on every unrelated insert).                 - \\
  const __project_uuid = selected?.project_uuid ?? null
  const __script_uuid  = selected?.script_uuid  ?? null
  const __cache_key    = __script_uuid ? `${__script_uuid}:${range}` : null
  const __is_cached    = __cache_key != null && cache[__cache_key] != null

  // - one request per (script, range); a cached pair re-renders without a network call and nothing polls. - \\
  useEffect(() => {

    if (__demo) return
    if (!__project_uuid || !__script_uuid || !can_view_analytics || __is_cached) return

    const __key = `${__script_uuid}:${range}`

    const __ctrl = new AbortController()
    abort.current?.abort()
    abort.current = __ctrl

    set_loading(true)
    set_failed(false)

    fetch(
      `/api/v3/projects/${__project_uuid}/scripts/${__script_uuid}/analytics?days=${range}`,
      { signal: __ctrl.signal },
    )
      .then(r => r.json())
      .then((env: { success: boolean; data?: script_analytics_response }) => {
        if (__ctrl.signal.aborted) return
        if (env.success && env.data) {
          set_cache(prev => ({ ...prev, [__key]: env.data as script_analytics_response }))
        } else {
          set_failed(true)
        }
      })
      .catch(err => { if (err?.name !== 'AbortError') set_failed(true) })
      .finally(() => { if (!__ctrl.signal.aborted) set_loading(false) })

    return () => __ctrl.abort()

  }, [__project_uuid, __script_uuid, range, __is_cached, can_view_analytics, __demo])

  if (!can_view_analytics) {
    return (
      <Card>
        <Card.Content className="flex flex-col items-center justify-center gap-4 py-16">
          <div className="flex items-center justify-center w-12 h-12 rounded-2xl bg-foreground/[0.04]">
            <Lock size={22} color="currentColor" className="text-foreground/20" />
          </div>
          <div className="text-center">
            <p className="text-sm font-medium text-foreground/50">Analytics is not shared with you</p>
            <p className="text-xs text-foreground/25 mt-1">Ask the workspace owner for analytics access to see this tab.</p>
          </div>
        </Card.Content>
      </Card>
    )
  }

  if (!list_ready) {
    return (
      <div className="w-full space-y-4">
        <Skeleton className="h-7 w-48 rounded" />
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-[104px] rounded-3xl" />)}
        </div>
        <Skeleton className="h-72 w-full rounded-3xl" />
      </div>
    )
  }

  if (!selected) {
    // - two different dead ends: the account owns no scripts at all, or the routed id is not one of - \\
    // - its scripts (deleted, or someone else's).                                                    - \\
    const __empty_account = options.length === 0
    return (
      <Card>
        <Card.Content className="flex flex-col items-center justify-center gap-4 py-16">
          <div className="flex items-center justify-center w-12 h-12 rounded-2xl bg-foreground/[0.04]">
            <DocumentText size={22} color="currentColor" className="text-foreground/20" />
          </div>
          <div className="text-center">
            <p className="text-sm font-medium text-foreground/50">
              {__empty_account ? 'No scripts to analyse yet' : 'Script not found'}
            </p>
            <p className="text-xs text-foreground/25 mt-1">
              {__empty_account
                ? 'Add a script in the Projects tab; its analytics start collecting on the first run.'
                : 'This script is not in your workspace, or it was deleted. Open it again from the Projects tab.'
              }
            </p>
          </div>
          <Button variant="primary" size="sm" onPress={() => router.push('/scripts')}>Go to Projects</Button>
        </Card.Content>
      </Card>
    )
  }

  const __key = `${selected.script_uuid}:${range}`

  return (
    <ScriptAnalyticsOverview
      data       ={__demo ? demo_script_analytics(range) : cache[__key] ?? null}
      loading    ={!__demo && loading && !cache[__key]}
      error      ={!__demo && failed}
      range      ={range}
      script_name={selected.script_name}
    />
  )

}
