'use client'

// - project detail modal — overview stats for a single project (same shape as script_detail_modal). - \\
import { useState, useEffect }     from 'react'
import { Modal as HuiModal,
         useOverlayState }         from '@hui-component/modal'
import { Button }                  from '@hui-component/button'
import { Chip }                    from '@hui-component/chip'
import { Skeleton }                from '@hui-component/skeleton'
import { UsersGroupTwoRounded,
         UsersGroupRounded,
         UserBlock,
         ChartSquare,
         CrownLine,
         DocumentText,
         FolderOpen,
         Calendar,
         Copy,
         CheckCircle }             from '@solar-icons/react'
import { Xmark, Check }            from '@gravity-ui/icons'
import { cn }                      from '@/lib/utils'
import type { project_list_item }  from '@/models'
import { ExecutionResetDialog }    from '@/components/executions/execution_reset_dialog'

// !!! TYPES !!! \\

export interface project_detail_modal_props {
  project: project_list_item | null
  state  : ReturnType<typeof useOverlayState>
}

interface __project_stats {
  active_sessions  : number | null
  total_executions : number | null
  executions_24h   : number | null
  blacklisted_users: number | null
  total_users      : number | null
  total_scripts    : number | null
}

const __empty_stats: __project_stats = {
  active_sessions  : null,
  total_executions : null,
  executions_24h   : null,
  blacklisted_users: null,
  total_users      : null,
  total_scripts    : null,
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

// !!! ACTIVE SESSIONS CHIP !!! \\

/**
 * @description live session indicator in the header — success (green) when sessions are live,
 *              muted gray when zero. mirrors the chip on the scripts-page project cards.
 * @param {{ count: number }} props
 * @returns {JSX.Element}
 */
function ActiveSessionsChip({ count }: { count: number }) {
  const __live  = count > 0
  const __label = `${count.toLocaleString()} active session${count === 1 ? '' : 's'}`
  return (
    <Chip color={__live ? 'success' : 'default'} size="sm" title={`Total ${__label}`}>
      <Check width={12} />
      <Chip.Label className="font-normal">{__label}</Chip.Label>
    </Chip>
  )
}

// !!! PROJECT DETAIL MODAL !!! \\

/**
 * @description project detail modal showing project-level rollups (active sessions, total executes,
 *              24h executes, banned users, total users, total scripts) plus created date and a
 *              copyable project ID. stats are fetched per-open via /projects/:uuid/stats.
 * @param {project_detail_modal_props} props
 * @returns {JSX.Element}
 */
export function ProjectDetailModal({ project, state }: project_detail_modal_props) {

  const [stats,       set_stats]       = useState<__project_stats>(__empty_stats)
  const [stats_error, set_stats_error] = useState(false)
  const [uuid_copied, set_uuid_copied] = useState(false)

  // - reset + fetch stats whenever the modal opens for a (new) project - \\
  useEffect(() => {

    if (!state.isOpen || !project) return

    set_stats(__empty_stats)
    set_stats_error(false)
    set_uuid_copied(false)

    fetch_stats()

  }, [state.isOpen, project?.uuid])

  // - GET stats endpoint - \\
  const fetch_stats = () => {

    if (!project) return

    fetch(`/api/v3/projects/${project.uuid}/stats`)
      .then(r => r.json())
      .then((res: { success: boolean; data?: __project_stats }) => {
        if (res.success && res.data) {
          set_stats({
            active_sessions  : res.data.active_sessions   ?? 0,
            total_executions : res.data.total_executions  ?? 0,
            executions_24h   : res.data.executions_24h    ?? 0,
            blacklisted_users: res.data.blacklisted_users ?? 0,
            total_users      : res.data.total_users       ?? 0,
            total_scripts    : res.data.total_scripts     ?? 0,
          })
          set_stats_error(false)
        } else {
          set_stats_error(true)
        }
      })
      .catch(() => set_stats_error(true))

  }

  // - copy project UUID — clipboard with execCommand fallback for older browsers - \\
  const handle_copy_uuid = () => {
    if (!project) return
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(project.uuid).then(() => {
        set_uuid_copied(true)
        setTimeout(() => set_uuid_copied(false), 2000)
      }).catch(() => {})
    } else {
      const _el          = document.createElement('textarea')
      _el.value          = project.uuid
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

  // - header chip uses the freshly-fetched count, falling back to the cached prop while it loads - \\
  const __session_count = stats.active_sessions ?? project?.active_sessions ?? 0

  return (
    <HuiModal state={state}>
      <HuiModal.Backdrop isDismissable>
        <HuiModal.Container placement="center">
          <HuiModal.Dialog className="!p-0 overflow-hidden liquid-glass-border sm:!max-w-[480px] max-h-[calc(100dvh-2rem)] sm:max-h-[640px] flex flex-col">

            {project && (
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

                {/* - header: project name + active sessions chip + created - */}
                <div className="px-5 pt-5 pb-4 border-b border-separator">
                  <div className="flex items-center gap-2 flex-wrap">
                    <FolderOpen size={18} color="currentColor" weight="Bold" className="shrink-0 text-foreground/50" />
                    <p className="text-[17px] font-normal text-foreground/100 truncate leading-tight" style={{ letterSpacing: '-0.2px' }}>
                      {project.name}
                    </p>
                    <ActiveSessionsChip count={__session_count} />
                  </div>
                  {project.created_at !== '—' && (
                    <p className="mt-1 text-[12px] text-foreground/40">Created {project.created_at}</p>
                  )}
                </div>

                {/* - overview stat rows - */}
                <div className="overflow-y-auto" style={{ maxHeight: 'min(440px, calc(100dvh - 240px))' }}>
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

                    <div className="flex items-center gap-4 px-5 py-2.5">
                      <div className="flex items-center gap-2.5 w-44 shrink-0">
                        <UsersGroupRounded size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                        <span className="text-[13px] text-foreground/40">Total Users</span>
                      </div>
                      <StatValue value={stats.total_users} error={stats_error} />
                    </div>

                    <div className="flex items-center gap-4 px-5 py-2.5">
                      <div className="flex items-center gap-2.5 w-44 shrink-0">
                        <UserBlock size={13} color="currentColor" weight="Bold" className="text-danger/70" />
                        <span className="text-[13px] text-foreground/40">Blacklisted Users</span>
                      </div>
                      <StatValue value={stats.blacklisted_users} error={stats_error} />
                    </div>

                    <div className="flex items-center gap-4 px-5 py-2.5">
                      <div className="flex items-center gap-2.5 w-44 shrink-0">
                        <DocumentText size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                        <span className="text-[13px] text-foreground/40">Total Scripts</span>
                      </div>
                      <StatValue value={stats.total_scripts} error={stats_error} />
                    </div>

                    <div className="flex items-center gap-4 px-5 py-2.5">
                      <div className="flex items-center gap-2.5 w-44 shrink-0">
                        <Calendar size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                        <span className="text-[13px] text-foreground/40">Created</span>
                      </div>
                      <span className="text-[13px] text-foreground/75">{project.created_at}</span>
                    </div>

                    {/* project UUID with copy button */}
                    <div className="flex items-center gap-4 px-5 py-2.5">
                      <div className="flex items-center gap-2.5 w-44 shrink-0">
                        <Copy size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                        <span className="text-[13px] text-foreground/40">Project ID</span>
                      </div>
                      <button
                        type     ="button"
                        onClick  ={handle_copy_uuid}
                        className="flex items-center gap-1.5 text-[12px] font-mono text-foreground/55 hover:text-foreground/80 transition-colors min-w-0"
                      >
                        <span className="truncate">{project.uuid}</span>
                        {uuid_copied
                          ? <CheckCircle size={13} color="currentColor" className="shrink-0" />
                          : <Copy        size={13} color="currentColor" className="shrink-0" />
                        }
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-4 px-5 py-3">
                      <div>
                        <p className="text-[13px] text-danger/80">Project danger zone</p>
                        <p className="text-[11px] text-foreground/30">Reset all script and user execution statistics.</p>
                      </div>
                      <ExecutionResetDialog
                        scope_type ="project"
                        target_name={project.name}
                        project_id ={project.uuid}
                        on_complete={() => fetch_stats()}
                      />
                    </div>

                  </div>
                </div>

              </div>
            )}

          </HuiModal.Dialog>
        </HuiModal.Container>
      </HuiModal.Backdrop>
    </HuiModal>
  )

}
