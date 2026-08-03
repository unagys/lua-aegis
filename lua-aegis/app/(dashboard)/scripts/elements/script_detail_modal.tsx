'use client'

// - script detail modal — overview + manage tabs (same shape as users/elements/user_detail_modal). - \\
import { useState, useEffect,
         useRef, useCallback }   from 'react'
import { useRouter }             from 'next/navigation'
import { Modal as HuiModal,
         useOverlayState }       from '@hui-component/modal'
import { Button }                from '@hui-component/button'
import { toast }                 from '@hui-component/toast'
import { Chip }                  from '@hui-component/chip'
import { Tooltip }               from '@hui-component/tooltip'
import { Skeleton }              from '@hui-component/skeleton'
import { ProgressBar }           from '@hui-component/progress'
import { UsersGroupTwoRounded,
         ChartSquare,
         CrownLine,
         DocumentText,
         Calendar,
         ClockCircle,
         Key,
         Power,
         AlarmAdd,
         DownloadMinimalistic,
         ChatRound,
         Restart,
         GraphNewUp,
         Copy,
         CheckCircle }           from '@solar-icons/react'
import { Xmark }                 from '@gravity-ui/icons'
import { cn,
         csrf_fetch }            from '@/lib/utils'
import type { project_script_item } from '@/models'
import { ScriptRestartModal }         from './script_restart_modal'
import { ScriptScheduleRestartModal } from './script_schedule_restart_modal'
import { ScriptBroadcastModal }       from './script_broadcast_modal'
import { ExecutionResetDialog }       from '@/components/executions/execution_reset_dialog'
import { useWorkspace }               from '@/components/layout/workspace_provider'

// !!! TYPES !!! \\

export interface script_detail_modal_props {
  script      : project_script_item | null
  project_uuid: string | null
  state       : ReturnType<typeof useOverlayState>
}

interface __script_stats {
  active_sessions          : number | null
  total_executions         : number | null
  executions_24h           : number | null
  next_scheduled_restart_at: number | null
}

// !!! HELPERS !!! \\

/**
 * @description formats raw version number to dotted semver string
 * @param {string} v - raw version e.g. "1000"
 * @returns {string} e.g. "v1.0.0.0"
 */
function fmt_version(v: string): string {
  const n = parseInt(v, 10)
  if (isNaN(n)) return v
  return `v${String(n).padStart(4, '0').split('').join('.')}`
}

/**
 * @description short relative-time string for a future unix timestamp ("in 5m", "in 2h", "in 3d").
 *   returns "now" when within a minute, "—" for past timestamps. used alongside the absolute
 *   datetime so the owner gets both at-a-glance "soon?" + concrete date/time.
 * @param {number} unix_s
 * @returns {string}
 */
function fmt_relative_future(unix_s: number): string {
  const __delta = unix_s - Math.floor(Date.now() / 1000)
  if (__delta <= 0)         return '—'
  if (__delta < 60)         return 'in <1m'
  if (__delta < 60 * 60)    return `in ${Math.round(__delta / 60)}m`
  if (__delta < 60 * 60 * 24) return `in ${Math.round(__delta / 3600)}h`
  return `in ${Math.round(__delta / 86400)}d`
}

// !!! ANIMATED TAB CONTENT !!! \\

/**
 * @description wraps tab content with an animated height transition driven by ResizeObserver;
 *              only allows height to shrink on tab switches — internal collapsibles never
 *              cause the modal to reposition. mirrors the helper in users/elements/user_detail_modal.
 * @param {{ children: React.ReactNode, tab_key: string, max_height_offset?: number }} props
 * @returns {JSX.Element}
 */
function AnimatedTabContent({ children, tab_key, max_height_offset = 0 }: {
  children          : React.ReactNode
  tab_key           : string
  max_height_offset?: number
}) {

  const inner_ref            = useRef<HTMLDivElement>(null)
  const [height, set_height] = useState<number | null>(null)

  useEffect(() => {

    const el = inner_ref.current
    if (!el) return

    const ro = new ResizeObserver(entries => {
      const h = entries[0]?.contentRect.height
      if (h == null) return
      set_height(h)
    })

    ro.observe(el)
    return () => ro.disconnect()

  }, [tab_key])

  return (
    <div
      className="overflow-hidden min-h-0"
      style={{
        height    : height !== null ? `${height}px` : 'auto',
        transition: 'height 280ms cubic-bezier(0.4, 0, 0.2, 1)',
      }}
    >
      <div
        ref      ={inner_ref}
        className="overflow-y-auto"
        style    ={{ maxHeight: `min(${400 - max_height_offset}px, calc(100dvh - ${280 + max_height_offset}px))` }}
      >
        {children}
      </div>
    </div>
  )

}

// !!! STAT VALUE !!! \\

/**
 * @description renders a stat number with skeleton while pending, em-dash on error
 * @param {{ value: number | null; error: boolean }} props
 * @returns {JSX.Element}
 */
function StatValue({ value, error }: { value: number | null; error: boolean }) {
  if (value === null && !error) return <Skeleton className="h-4 w-12 rounded-md" />
  return (
    <span className="text-[13px] text-foreground/75 tabular-nums">
      {error ? '—' : (value ?? 0).toLocaleString()}
    </span>
  )
}

// !!! SCRIPT DETAIL MODAL !!! \\

/**
 * @description tabbed script detail modal with Overview (stats + metadata + UUID) and Manage
 *              (restart now, schedule restart, download loader). stats are fetched per-open via
 *              /scripts/:uuid/stats; restart actions live in their own confirm modals.
 * @param {script_detail_modal_props} props
 * @returns {JSX.Element}
 */
export function ScriptDetailModal({ script, project_uuid, state }: script_detail_modal_props) {

  const { can }              = useWorkspace()
  const router               = useRouter()
  const can_manage_scripts   = can('scripts_manage')
  const can_view_analytics   = can('analytics_view')
  const can_clear_executions = can('executions_clear')

  const [view_tab,    set_view_tab]    = useState<'overview' | 'manage'>('overview')

  const [stats,         set_stats]         = useState<__script_stats>({ active_sessions: null, total_executions: null, executions_24h: null, next_scheduled_restart_at: null })
  const [stats_error,   set_stats_error]   = useState(false)

  const [downloading,   set_downloading]   = useState(false)
  const [dl_progress,   set_dl_progress]   = useState(0)
  const [show_dl_bar,   set_show_dl_bar]   = useState(false)

  const [uuid_copied,   set_uuid_copied]   = useState(false)

  // - child modals (restart now + schedule) — own form state internally - \\
  const restart_state          = useOverlayState()
  const schedule_restart_state = useOverlayState()
  const broadcast_state        = useOverlayState()

  // - GET stats endpoint — also called from on_done after restart so the count refreshes - \\
  const fetch_stats = useCallback(() => {

    if (!script || !project_uuid) return

    fetch(`/api/v3/projects/${project_uuid}/scripts/${script.uuid}/stats`)
      .then(r => r.json())
      .then((res: { success: boolean; data?: __script_stats }) => {
        if (res.success && res.data) {
          set_stats({
            active_sessions          : res.data.active_sessions           ?? 0,
            total_executions         : res.data.total_executions          ?? 0,
            executions_24h           : res.data.executions_24h            ?? 0,
            next_scheduled_restart_at: res.data.next_scheduled_restart_at ?? null,
          })
          set_stats_error(false)
        } else {
          set_stats_error(true)
        }
      })
      .catch(() => set_stats_error(true))

  }, [project_uuid, script])

  // - reset + fetch stats whenever the modal opens for a new script - \\
  useEffect(() => {

    if (!state.isOpen || !script || !project_uuid) return

    set_view_tab('overview')
    set_stats({ active_sessions: null, total_executions: null, executions_24h: null, next_scheduled_restart_at: null })
    set_stats_error(false)
    set_show_dl_bar(false)
    set_dl_progress(0)
    set_uuid_copied(false)

    fetch_stats()

  }, [state.isOpen, script, project_uuid, fetch_stats])

  // - download loader (with progress bar overlay in the manage tab) - \\
  const handle_download = async () => {

    if (!script || !project_uuid) return

    set_downloading(true)
    set_dl_progress(0)
    set_show_dl_bar(true)

    // - animate progress to 80% while fetching - \\
    const __interval = setInterval(() => {
      set_dl_progress(p => {
        const __step = (80 - p) * 0.12
        return Math.min(p + Math.max(__step, 0.5), 80)
      })
    }, 80)

    try {
      const res = await csrf_fetch(`/api/v3/projects/${project_uuid}/scripts/${script.uuid}/loader`)
      clearInterval(__interval)

      if (!res.ok) {
        toast.danger('Download failed')
        return
      }

      const blob = await res.blob()
      set_dl_progress(100)
      await new Promise<void>(r => setTimeout(r, 500))

      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      a.download = `${script.name}.lua`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000)

      toast.success('Loader downloaded')
    } catch {
      clearInterval(__interval)
      toast.danger('Network error')
    } finally {
      set_downloading(false)
      set_dl_progress(0)
      setTimeout(() => set_show_dl_bar(false), 300)
    }

  }

  // - copy script UUID — clipboard with execCommand fallback for older browsers - \\
  const handle_copy_uuid = () => {
    if (!script) return
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(script.uuid).then(() => {
        set_uuid_copied(true)
        setTimeout(() => set_uuid_copied(false), 2000)
      }).catch(() => toast.danger('Copy failed'))
    } else {
      const _el          = document.createElement('textarea')
      _el.value          = script.uuid
      _el.style.position = 'fixed'
      _el.style.opacity  = '0'
      document.body.appendChild(_el)
      _el.select()
      document.execCommand('copy')
      document.body.removeChild(_el)
      set_uuid_copied(true)
      setTimeout(() => set_uuid_copied(false), 2000)
    }
  }

  return (
    <>
      {/* - confirm + schedule modals — own their form state, handlers, and API calls. - */}
      {can_manage_scripts && <ScriptRestartModal
        state          ={restart_state}
        script_uuid    ={script?.uuid       ?? null}
        project_uuid   ={project_uuid}
        script_name    ={script?.name}
        active_sessions={stats.active_sessions}
        on_done        ={fetch_stats}
      />}
      {can_manage_scripts && <ScriptScheduleRestartModal
        state       ={schedule_restart_state}
        script_uuid ={script?.uuid     ?? null}
        project_uuid={project_uuid}
        script_name ={script?.name}
        on_done     ={fetch_stats}
      />}
      {can_manage_scripts && script?.uuid && project_uuid && (
        <ScriptBroadcastModal
          state          ={broadcast_state}
          project_uuid   ={project_uuid}
          script_uuid    ={script.uuid}
          active_sessions={stats.active_sessions}
        />
      )}

      <HuiModal state={state}>
        <HuiModal.Backdrop isDismissable>
          <HuiModal.Container placement="center">
            <HuiModal.Dialog className="!p-0 overflow-hidden liquid-glass-border sm:!max-w-[480px] max-h-[calc(100dvh-2rem)] sm:max-h-[640px] flex flex-col">

              {script && (
                <div className="flex flex-col relative flex-1 min-h-0">

                  {/* - close button: absolute top-right - */}
                  <Button
                    isIconOnly
                    variant  ="ghost"
                    size     ="sm"
                    aria-label="Close"
                    onPress  ={state.close}
                    className="absolute top-3 right-3 z-20 bg-default/40 backdrop-blur-md hover:bg-default/65 liquid-glass-border"
                  >
                    <Xmark />
                  </Button>

                  {/* - header: script name + status chip + version - */}
                  <div className="px-5 pt-5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <DocumentText size={18} color="currentColor" weight="Bold" className="shrink-0 text-foreground/50" />
                      <p className="text-[17px] font-normal text-foreground/100 truncate leading-tight" style={{ letterSpacing: '-0.2px' }}>
                        {script.name}
                      </p>
                      <Chip
                        color  ={script.status === 'active' ? 'success' : 'default'}
                        variant="soft"
                        size   ="sm"
                      >
                        {script.status === 'active' ? 'Active' : 'Inactive'}
                      </Chip>
                      {script.hardened && (
                        <Chip color="success" variant="soft" size="sm">Hardened</Chip>
                      )}
                      {script.needs_update && (
                        <Tooltip>
                          <Tooltip.Trigger>
                            <Chip color="danger" variant="soft" size="sm" className="cursor-help">Need Update</Chip>
                          </Tooltip.Trigger>
                          <Tooltip.Content>
                            This script still runs, but it&apos;s missing the latest security update. Re-obfuscate it to fully protect its source.
                          </Tooltip.Content>
                        </Tooltip>
                      )}
                    </div>
                    <p className="mt-0.5 text-[12px] text-foreground/40 font-mono">
                      {fmt_version(script.version)}
                    </p>
                  </div>

                  {/* - tab bar - */}
                  <div className="relative mt-4">
                    <div className="absolute bottom-0 inset-x-0 h-px bg-separator pointer-events-none" />
                    <div className="flex overflow-x-auto overflow-y-hidden scrollbar-hide px-4 gap-0.5">
                      {([
                        { id: 'overview' as const, label: 'Overview' },
                        ...(can_manage_scripts ? [{ id: 'manage' as const, label: 'Manage' }] : []),
                      ]).map(({ id, label }) => (
                        <button
                          key      ={id}
                          onClick  ={() => set_view_tab(id)}
                          className={cn(
                            'relative text-[13px] px-4 py-2.5 transition-colors whitespace-nowrap shrink-0',
                            'after:absolute after:bottom-0 after:inset-x-0 after:h-[1.5px] after:transition-colors',
                            view_tab === id
                              ? 'text-foreground/80 after:bg-foreground/60'
                              : 'text-foreground/35 after:bg-transparent hover:text-foreground/55',
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* - tab content - */}
                  <AnimatedTabContent tab_key={view_tab}>

                    {/* OVERVIEW tab */}
                    {view_tab === 'overview' && (
                      <div className="divide-y divide-separator pb-2">

                        <div className="flex items-center gap-4 px-5 py-2.5">
                          <div className="flex items-center gap-2.5 w-44 shrink-0">
                            <UsersGroupTwoRounded size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                            <span className="text-[13px] text-foreground/40">Active Sessions</span>
                          </div>
                          <StatValue value={stats.active_sessions} error={stats_error} />
                        </div>

                        <div className="flex items-center gap-4 px-5 py-2.5">
                          <div className="flex items-center gap-2.5 w-44 shrink-0">
                            <CrownLine size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                            <span className="text-[13px] text-foreground/40">Total Executions</span>
                          </div>
                          <StatValue value={stats.total_executions} error={stats_error} />
                        </div>

                        <div className="flex items-center gap-4 px-5 py-2.5">
                          <div className="flex items-center gap-2.5 w-44 shrink-0">
                            <ChartSquare size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                            <span className="text-[13px] text-foreground/40">Executions (24h)</span>
                          </div>
                          <StatValue value={stats.executions_24h} error={stats_error} />
                        </div>

                        {/* Next scheduled restart — only rendered when one is pending so the row doesn't add noise */}
                        {stats.next_scheduled_restart_at != null && (
                          <div className="flex items-center gap-4 px-5 py-2.5">
                            <div className="flex items-center gap-2.5 w-44 shrink-0">
                              <AlarmAdd size={13} color="currentColor" weight="Bold" className="text-warning/70" />
                              <span className="text-[13px] text-foreground/40">Next Restart</span>
                            </div>
                            <div className="flex items-baseline gap-2 min-w-0">
                              <span className="text-[13px] text-foreground/85 truncate">
                                {new Date(stats.next_scheduled_restart_at * 1000).toLocaleString()}
                              </span>
                              <span className="text-[11px] text-warning/70 font-mono shrink-0">
                                {fmt_relative_future(stats.next_scheduled_restart_at)}
                              </span>
                            </div>
                          </div>
                        )}

                        <div className="flex items-center gap-4 px-5 py-2.5">
                          <div className="flex items-center gap-2.5 w-44 shrink-0">
                            <Key size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                            <span className="text-[13px] text-foreground/40">Version</span>
                          </div>
                          <span className="text-[13px] text-foreground/75 font-mono">{fmt_version(script.version)}</span>
                        </div>

                        <div className="flex items-center gap-4 px-5 py-2.5">
                          <div className="flex items-center gap-2.5 w-44 shrink-0">
                            <ClockCircle size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                            <span className="text-[13px] text-foreground/40">Last Updated</span>
                          </div>
                          <span className="text-[13px] text-foreground/75">{script.updated_at}</span>
                        </div>

                        <div className="flex items-center gap-4 px-5 py-2.5">
                          <div className="flex items-center gap-2.5 w-44 shrink-0">
                            <Calendar size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                            <span className="text-[13px] text-foreground/40">Created</span>
                          </div>
                          <span className="text-[13px] text-foreground/75">{script.created_at}</span>
                        </div>

                        {/* script UUID with copy button */}
                        <div className="flex items-center gap-4 px-5 py-2.5">
                          <div className="flex items-center gap-2.5 w-44 shrink-0">
                            <Copy size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                            <span className="text-[13px] text-foreground/40">Script ID</span>
                          </div>
                          <button
                            type     ="button"
                            onClick  ={handle_copy_uuid}
                            className="flex items-center gap-1.5 text-[12px] font-mono text-foreground/55 hover:text-foreground/80 transition-colors min-w-0"
                          >
                            <span className="truncate">{script.uuid}</span>
                            {uuid_copied
                              ? <CheckCircle size={13} color="currentColor" className="shrink-0" />
                              : <Copy        size={13} color="currentColor" className="shrink-0" />
                            }
                          </button>
                        </div>

                      </div>
                    )}

                    {/* MANAGE tab */}
                    {view_tab === 'manage' && can_manage_scripts && (
                      <div className="px-5 pt-4 pb-5 space-y-5">

                        {/* ANALYTICS — leaves the modal for the script-scoped analytics view */}
                        {can_view_analytics && (
                          <section className="space-y-1.5">
                            <p className="px-1 text-[11px] text-foreground/40">Analytics</p>
                            <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden">
                              <div className="px-4 py-3 flex items-center justify-between gap-3">
                                <div className="flex items-center gap-3 min-w-0">
                                  <GraphNewUp size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                                  <div className="min-w-0">
                                    <p className="text-[13px] text-foreground/85">Script Analytics</p>
                                    <p className="text-[11px] text-foreground/40">Executions, why users fail to run, and performance</p>
                                  </div>
                                </div>
                                <Button
                                  variant="primary"
                                  size   ="sm"
                                  onPress={() => {
                                    state.close()
                                    router.push(`/scripts/${script.uuid}/analytics`)
                                  }}
                                >
                                  Open
                                </Button>
                              </div>
                            </div>
                          </section>
                        )}

                        {/* SESSIONS — restart now + schedule restart */}
                        <section className="space-y-1.5">
                          <p className="px-1 text-[11px] text-foreground/40">Sessions</p>
                          <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden divide-y divide-separator">

                            {/* restart now */}
                            <div className="px-4 py-3 flex items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <Power size={15} color="currentColor" weight="Bold" className="text-danger/80 shrink-0" />
                                <div className="min-w-0">
                                  <p className="text-[13px] text-foreground/85">Restart Script</p>
                                  <p className="text-[11px] text-foreground/40">Kick every active session</p>
                                </div>
                              </div>
                              <Button
                                variant   ="danger-soft"
                                size      ="sm"
                                isDisabled={!stats.active_sessions || stats.active_sessions === 0}
                                onPress   ={() => restart_state.open()}
                              >
                                Restart
                              </Button>
                            </div>

                            {/* message all active users */}
                            <div className="px-4 py-3 flex items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <ChatRound size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                                <div className="min-w-0">
                                  <p className="text-[13px] text-foreground/85">Message All Active Users</p>
                                  <p className="text-[11px] text-foreground/40">Sends an in-game toast to every active user</p>
                                </div>
                              </div>
                              <Button
                                variant   ="primary"
                                size      ="sm"
                                isDisabled={!stats.active_sessions || stats.active_sessions === 0}
                                onPress   ={() => broadcast_state.open()}
                              >
                                Send
                              </Button>
                            </div>

                            {/* schedule restart */}
                            <div className="px-4 py-3 flex items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <AlarmAdd size={15} color="currentColor" weight="Bold" className={cn('shrink-0', stats.next_scheduled_restart_at != null ? 'text-warning/80' : 'text-foreground/45')} />
                                <div className="min-w-0">
                                  <p className="text-[13px] text-foreground/85">Schedule Restart</p>
                                  {stats.next_scheduled_restart_at != null
                                    ? (
                                      <p className="text-[11px] text-warning/75">
                                        Currently set for {new Date(stats.next_scheduled_restart_at * 1000).toLocaleString()}
                                        <span className="ml-1.5 font-mono text-warning/60">({fmt_relative_future(stats.next_scheduled_restart_at)})</span>
                                      </p>
                                    )
                                    : <p className="text-[11px] text-foreground/40">Pick a time. Everyone running this gets kicked when it hits.</p>
                                  }
                                </div>
                              </div>
                              <Button
                                variant ="primary"
                                size    ="sm"
                                onPress ={() => schedule_restart_state.open()}
                              >
                                {stats.next_scheduled_restart_at != null ? 'Reschedule' : 'Schedule'}
                              </Button>
                            </div>

                          </div>
                        </section>

                        {/* LOADER — download the per-script loader */}
                        <section className="space-y-1.5">
                          <p className="px-1 text-[11px] text-foreground/40">Loader</p>
                          <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden">
                            <div className="px-4 py-3 flex items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <DownloadMinimalistic size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                                <div className="min-w-0">
                                  <p className="text-[13px] text-foreground/85">Download Loader</p>
                                  <p className="text-[11px] text-foreground/40">The file you give users to run this script</p>
                                </div>
                              </div>
                              <Button
                                variant   ="primary"
                                size      ="sm"
                                isDisabled={downloading}
                                onPress   ={handle_download}
                              >
                                {downloading ? 'Downloading...' : 'Download'}
                              </Button>
                            </div>
                            {show_dl_bar && (
                              <div className="px-4 pb-3 flex flex-col gap-1.5">
                                <ProgressBar aria-label="Download progress" value={dl_progress} minValue={0} maxValue={100}>
                                  <ProgressBar.Track>
                                    <ProgressBar.Fill />
                                  </ProgressBar.Track>
                                </ProgressBar>
                                <p className="text-[11px] text-foreground/40 tabular-nums">{Math.round(dl_progress)}%</p>
                              </div>
                            )}
                          </div>
                        </section>

                        {/* DATA — logical execution counter reset (dialog self-gates too) */}
                        {can_clear_executions && (
                          <section className="space-y-1.5">
                            <p className="px-1 text-[11px] text-foreground/40">Data</p>
                            <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden">
                              <div className="px-4 py-3 flex items-center justify-between gap-3">
                                <div className="flex items-center gap-3 min-w-0">
                                  <Restart size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                                  <div className="min-w-0">
                                    <p className="text-[13px] text-foreground/85">Clear executions</p>
                                    <p className="text-[11px] text-foreground/40">Resets the counters. Raw activity stays in Audit.</p>
                                  </div>
                                </div>
                                <ExecutionResetDialog
                                  scope_type ="script"
                                  target_name={script.name}
                                  project_id ={project_uuid ?? undefined}
                                  script_id  ={script.uuid}
                                  on_complete={() => fetch_stats()}
                                />
                              </div>
                            </div>
                          </section>
                        )}

                      </div>
                    )}

                  </AnimatedTabContent>

                </div>
              )}

            </HuiModal.Dialog>
          </HuiModal.Container>
        </HuiModal.Backdrop>
      </HuiModal>
    </>
  )

}
