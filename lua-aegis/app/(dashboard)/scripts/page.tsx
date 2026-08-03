'use client'

// - lua-aegis scripts page — project + script management - \\
import { useState, useEffect, useCallback } from 'react'
import { useRouter }                        from 'next/navigation'
import { FolderOpen,
         DocumentText,
         TrashBinTrash,
         DownloadMinimalistic }            from '@solar-icons/react'
import { Plus, Check }                     from '@gravity-ui/icons'
import { cn }                              from '@/lib/utils'
import { csrf_fetch }                      from '@/lib/utils'
import { PLAN_LIMITS }                     from '@/lib/plan_limits'
import { useSession }                      from '@/components/layout/layout_components'
import { useWorkspace }                    from '@/components/layout/workspace_provider'
import { usePreviewSeed }                  from '@/components/marketing/preview_seed'
import { EditScriptModal }                 from '@/components/features/edit_script_modal'
import { AddScriptModal }                  from '@/components/features/add_script_modal'
import { ScriptDetailModal }               from './elements/script_detail_modal'
import { ProjectDetailModal }              from './elements/project_detail_modal'
import { AppModal,
         useOverlayState }                 from '@hui-component/modal'
import { Button }                          from '@hui-component/button'
import { toast }                           from '@hui-component/toast'
import { Chip }                            from '@hui-component/chip'
import { Tooltip }                         from '@hui-component/tooltip'
import { Card }                            from '@hui-component/card'
import { Dropdown, Label }                 from '@hui-component/dropdown'
import { Table }                           from '@hui-component/table'
import { Skeleton }                        from '@hui-component/skeleton'
import { Switch }                          from '@hui-component/switch'
import { ProgressBar, ProgressCircle }     from '@hui-component/progress'
import { Popover }                         from '@hui-component/popover'
import type { project_list_item,
              project_script_item,
              account_project,
              account_details_response,
              account_plan }               from '@/models'

// !!! DATA TRANSFORM !!! \\

/**
 * @description map account_project (from details endpoint) to project_list_item (UI model)
 * @param {account_project} p  - raw project from account details
 * @returns {project_list_item}
 *
 * NOTE: row keys (`id`, `project_id`) now derive from the project UUID directly, NOT from the
 * `array.map((_, index) => index + 1)` pattern used previously. Index-based keys shift whenever the
 * scripts list mutates (add/delete), causing React to reconcile rows incorrectly (e.g. edit modal
 * binding to a stale row). UUIDs are stable across mutations.
 */
function map_to_project(p: account_project): project_list_item {
  return {
    id             : p.uuid,
    name           : p.name,
    uuid           : p.uuid,
    created_at     : p.created_at_unx
      ? new Date(p.created_at_unx * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
      : '—',
    active_sessions: p.active_sessions ?? 0,
    scripts        : p.scripts.map((s): project_script_item => ({
      id             : s.uuid,
      project_id     : p.uuid,
      name           : s.name,
      status         : s.script_enabled ? 'active' : 'inactive',
      version        : s.version,
      updated_at     : new Date(s.last_edit_un * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }),
      uuid           : s.uuid,
      created_at     : s.created_at_unx
        ? new Date(s.created_at_unx * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
        : '—',
      ffa_mode       : s.freeforall,
      hardened       : s.hardened,
      needs_update   : s.needs_update,
      dev_consoles   : s.devconsoles,
      heartbeat      : s.heartbeat,
      fast_mode      : s.fastmode,
      auto_sec_update: s.auto_security_update,
      project_uuid_raw: p.uuid,
    })),
  }
}

// !!! VERSION FORMATTER !!! \\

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

// !!! SCRIPT STATUS CHIP !!! \\

/**
 * @description script status chip — active / inactive / draft
 * @param {{ status: project_script_item['status'] }} props
 * @returns {JSX.Element}
 */
function ScriptStatusChip({ status }: { status: project_script_item['status'] }) {
  const map: Record<project_script_item['status'], { label: string; color: 'success' | 'default' | 'warning' }> = {
    active  : { label: 'Active',   color: 'success' },
    inactive: { label: 'Disabled', color: 'default' },
    draft   : { label: 'Draft',    color: 'warning' },
  }
  const { label, color } = map[status]
  return <Chip color={color} variant="soft" size="sm">{label}</Chip>
}

// !!! ACTIVE SESSIONS CHIP !!! \\

/**
 * @description live session indicator shown beside the project title — a HeroUI chip with a check
 *   icon: success (green) when sessions are live, muted gray when zero.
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

// !!! LOADING SKELETON !!! \\

/**
 * @description stat + project card skeletons while data loads
 * @returns {JSX.Element}
 */
function PageSkeleton() {
  return (
    <div className="space-y-5">

      {/* - stat cards - */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i}>
            <Card.Content className="px-3 py-3 flex flex-col gap-2.5">
              <Skeleton className="h-3.5 w-28 rounded-md" />
              <Skeleton className="h-8 w-10 rounded-md" />
            </Card.Content>
          </Card>
        ))}
      </div>

      {/* - project cards - */}
      {Array.from({ length: 2 }).map((_, i) => (
        <Card key={i}>

          {/* - project header skeleton - */}
          <Card.Header>
            <div className="flex items-center justify-between w-full">
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-4 w-32 rounded-md" />
                <Skeleton className="h-3 w-44 rounded-md opacity-60" />
              </div>
              <div className="flex items-center gap-2">
                <Skeleton className="h-7 w-24 rounded-xl" />
                <Skeleton className="h-7 w-7 rounded-xl" />
              </div>
            </div>
          </Card.Header>

          {/* - table skeleton - */}
          <Card.Content className="p-0">
            <div className="px-4">

              {/* - column headers - */}
              <div className="flex items-center gap-4 py-2.5 border-b border-foreground/[0.06]">
                <Skeleton className="h-3 w-32 rounded-md" />
                <Skeleton className="h-3 w-14 rounded-md ml-auto" />
                <Skeleton className="h-3 w-14 rounded-md" />
                <Skeleton className="h-3 w-24 rounded-md" />
                <Skeleton className="h-3 w-5  rounded-md" />
              </div>

              {/* - table rows - */}
              {Array.from({ length: i === 0 ? 4 : 2 }).map((_, j) => (
                <div key={j} className="flex items-center gap-4 py-3 border-b border-foreground/[0.04] last:border-0">
                  {/* - toggle + name - */}
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <Skeleton className="h-5 w-9 rounded-full shrink-0" />
                    <Skeleton className="h-4 w-4 rounded-md shrink-0" />
                    <div className="flex flex-col gap-1 min-w-0">
                      <Skeleton className={`h-3.5 rounded-md ${j % 3 === 0 ? 'w-28' : j % 3 === 1 ? 'w-36' : 'w-24'}`} />
                      <Skeleton className="h-2.5 w-40 rounded-md opacity-50" />
                    </div>
                  </div>
                  {/* - status chip - */}
                  <Skeleton className="h-5 w-14 rounded-full shrink-0" />
                  {/* - version - */}
                  <Skeleton className="h-3.5 w-14 rounded-md shrink-0" />
                  {/* - last updated - */}
                  <Skeleton className="h-3.5 w-32 rounded-md shrink-0" />
                  {/* - actions - */}
                  <Skeleton className="h-6 w-6 rounded-lg shrink-0" />
                </div>
              ))}

            </div>
          </Card.Content>

        </Card>
      ))}

    </div>
  )
}

// !!! PAGE !!! \\

/**
 * @description projects page — stat cards + per-project script tables
 * @returns {JSX.Element}
 */
export default function ScriptsPage() {
  const { can } = useWorkspace()
  const can_manage_projects = can('projects_manage')
  const can_manage_scripts  = can('scripts_manage')
  const [projects,       set_projects]       = useState<project_list_item[]>([])
  const [loading,        set_loading]        = useState(true)
  const [delete_script,    set_delete_script]    = useState<{ script: project_script_item; project_uuid: string } | null>(null)
  const [delete_project,   set_delete_project]   = useState<project_list_item | null>(null)
  const [edit_script,      set_edit_script]       = useState<{ script: project_script_item; project_uuid: string } | null>(null)
  const [add_project_uuid, set_add_project_uuid]  = useState<string | null>(null)
  const [detail_script,    set_detail_script]     = useState<{ script: project_script_item; project_uuid: string } | null>(null)
  const [detail_project,   set_detail_project]    = useState<project_list_item | null>(null)
  const [toggling_ids,     set_toggling_ids]      = useState<Set<string>>(new Set())
  const [deleting_script,  set_deleting_script]   = useState(false)
  const [deleting_project, set_deleting_project]  = useState(false)
  const [downloading,      set_downloading]        = useState<string | null>(null)
  const [dl_progress,      set_dl_progress]         = useState(0)
  const [plan,             set_plan]               = useState<account_plan>('free')
  // - obfuscation quota state. obf_count = consumed this UTC month; obf_period = stored 'YYYY-MM'.   - \\
  // - if stored period != current UTC month, server resets count on next consume — UI mirrors that    - \\
  // - and shows the full cap until first consume of the new month.                                     - \\
  const [obf_count,        set_obf_count]          = useState<number>(0)
  const [obf_period,       set_obf_period]         = useState<string | null>(null)
  // - live usage counters (cap-aware "X of Y" display). server populates these in /accounts/details. - \\
  const [active_keys_used, set_active_keys_used]   = useState<number>(0)
  const [scripts_used,     set_scripts_used]       = useState<number>(0)
  const [projects_used,    set_projects_used]      = useState<number>(0)

  const router               = useRouter()
  const delete_script_state  = useOverlayState()
  const delete_project_state = useOverlayState()
  const add_script_state     = useOverlayState()
  const download_modal_state = useOverlayState()
  const detail_modal_state   = useOverlayState()
  const project_detail_state = useOverlayState()
  const { user }             = useSession()
  // - marketing hero preview: when seeded, hydrate from sample data + skip the fetch (null in app). - \\
  const __preview_seed       = usePreviewSeed()

  // - refetch /accounts/details and re-hydrate ALL counter state. called on initial mount AND after - \\
  // - any action that mutates obf_count / scripts_count / projects_count / active_keys_count (script   - \\
  // - create / edit-with-file / delete, project delete). without this the stat cards (esp. "Obfuscations - \\
  // - Used") stay frozen at their initial values until full page reload, even though the DB increments.  - \\
  const refresh_account_details = useCallback(async (signal?: AbortSignal) => {
    if (!user?.sub) return
    try {
      const res = await fetch(`/api/v3/accounts/${user.sub}/details?ignore=analytics`, signal ? { signal } : undefined)
      const env = await res.json() as { success: boolean; data: account_details_response }
      if (signal?.aborted) return
      if (env.success && env.data) {
        set_projects(env.data.projects.map(map_to_project))
        set_plan(env.data.account?.plan ?? 'free')
        set_obf_count(env.data.account?.obf_count  ?? 0)
        set_obf_period(env.data.account?.obf_period ?? null)
        set_active_keys_used(env.data.account?.active_keys_count ?? 0)
        set_scripts_used    (env.data.account?.scripts_count     ?? 0)
        set_projects_used   (env.data.account?.projects_count    ?? 0)
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') console.error(err)
    }
  }, [user?.sub])

  // - AbortController dedupes /details when StrictMode reruns the effect in dev - \\
  useEffect(() => {
    // - preview: seed real page state from sample account details, then skip the network entirely. - \\
    if (__preview_seed?.scripts) {
      const d = __preview_seed.scripts
      set_projects(d.projects.map(map_to_project))
      set_plan(d.account?.plan ?? 'free')
      set_obf_count(d.account?.obf_count  ?? 0)
      set_obf_period(d.account?.obf_period ?? null)
      set_active_keys_used(d.account?.active_keys_count ?? 0)
      set_scripts_used    (d.account?.scripts_count     ?? 0)
      set_projects_used   (d.account?.projects_count    ?? 0)
      set_loading(false)
      return
    }
    if (!user?.sub) return
    const controller = new AbortController()
    refresh_account_details(controller.signal).finally(() => {
      if (!controller.signal.aborted) set_loading(false)
    })
    return () => controller.abort()
  }, [user?.sub, refresh_account_details, __preview_seed])

  // - toggle script active / inactive (optimistic) - \\
  const handle_toggle = async (project_uuid: string, script: project_script_item) => {

    if (toggling_ids.has(script.uuid)) return
    const new_status = script.status === 'active' ? 'inactive' : 'active'

    set_toggling_ids(prev => new Set(prev).add(script.uuid))
    set_projects(prev => prev.map(p =>
      p.uuid !== project_uuid ? p : {
        ...p,
        scripts: p.scripts.map(s => s.uuid !== script.uuid ? s : { ...s, status: new_status }),
      }
    ))

    try {
      const res  = await csrf_fetch(`/api/v3/projects/${project_uuid}/scripts/${script.uuid}`, {
        method : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ status: new_status }),
      })
      const json = await res.json()
      if (!json.success) {
        // - revert on failure - \\
        set_projects(prev => prev.map(p =>
          p.uuid !== project_uuid ? p : {
            ...p,
            scripts: p.scripts.map(s => s.uuid !== script.uuid ? s : { ...s, status: script.status }),
          }
        ))
        toast.danger(json.error ?? 'Failed to update script')
      }
    } catch {
      set_projects(prev => prev.map(p =>
        p.uuid !== project_uuid ? p : {
          ...p,
          scripts: p.scripts.map(s => s.uuid !== script.uuid ? s : { ...s, status: script.status }),
        }
      ))
      toast.danger('Network error')
    } finally {
      set_toggling_ids(prev => { const s = new Set(prev); s.delete(script.uuid); return s })
    }

  }

  // - download loader - \\
  const handle_download = async (project_uuid: string, script: project_script_item) => {

    set_downloading(script.name)
    set_dl_progress(0)
    download_modal_state.open()

    // - animate progress to 80% while fetching - \\
    let __tick = 0
    const __interval = setInterval(() => {
      __tick++
      set_dl_progress(p => {
        const __target = 80
        const __step   = (__target - p) * 0.12
        return Math.min(p + Math.max(__step, 0.5), __target)
      })
    }, 80)

    try {
      const res = await csrf_fetch(`/api/v3/projects/${project_uuid}/scripts/${script.uuid}/loader`)
      clearInterval(__interval)
      if (!res.ok) { toast.danger('Download failed'); return }
      const blob = await res.blob()
      // - jump to 100 then save - \\
      set_dl_progress(100)
      await new Promise<void>(r => setTimeout(r, 600))
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      a.download = `${script.name}.lua`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
      await new Promise<void>(r => setTimeout(r, 400))
      toast.success('Loader downloaded')
    } catch {
      clearInterval(__interval)
      set_dl_progress(0)
      toast.danger('Network error')
    } finally {
      set_downloading(null)
      set_dl_progress(0)
      download_modal_state.close()
    }

  }

  // - delete script - \\
  const handle_delete_script = async () => {

    if (!delete_script) return
    const { script, project_uuid } = delete_script

    set_deleting_script(true)
    try {
      const res  = await csrf_fetch(`/api/v3/projects/${project_uuid}/scripts/${script.uuid}`, { method: 'DELETE' })
      const json = await res.json()

      if (!json.success) {
        toast.danger(json.error ?? 'Failed to delete script')
        return
      }

      set_projects(prev => prev.map(p =>
        p.uuid !== project_uuid ? p : {
          ...p,
          scripts: p.scripts.filter(s => s.uuid !== script.uuid),
        }
      ))
      // - scripts_used drops by one — refresh so the stat card mirrors the optimistic list update. - \\
      void refresh_account_details()
      toast.success('Script deleted')
      delete_script_state.close()
      set_delete_script(null)
    } catch {
      toast.danger('Network error')
    } finally {
      set_deleting_script(false)
    }

  }

  // - delete project - \\
  const handle_delete_project = async () => {

    if (!delete_project) return

    set_deleting_project(true)
    try {
      const res  = await csrf_fetch(`/api/v3/projects/${delete_project.uuid}`, { method: 'DELETE' })
      const json = await res.json()

      if (!json.success) {
        toast.danger(json.error ?? 'Failed to delete project')
        return
      }

      set_projects(prev => prev.filter(p => p.uuid !== delete_project.uuid))
      // - project + its scripts gone — refresh so projects_used + scripts_used stat cards stay correct. - \\
      void refresh_account_details()
      toast.success('Project deleted')
      delete_project_state.close()
      set_delete_project(null)
    } catch {
      toast.danger('Network error')
    } finally {
      set_deleting_project(false)
    }

  }

  // - derived stats - \\
  const all_scripts    = projects.flatMap(p => p.scripts)
  const total_scripts  = all_scripts.length
  const active_scripts = all_scripts.filter(s => s.status === 'active').length
  const total_projects = projects.length

  // - sisa monthly obfuscation. server tracks obf_count + obf_period (UTC-month 'YYYY-MM') per         - \\
  // - migration 078; reset happens on the first consume of a new month. UI mirrors that semantic so    - \\
  // - the counter doesn't lie during the month rollover boundary: if stored period != current UTC      - \\
  // - month, treat consumed=0 and show full cap.                                                        - \\
  const obf_limit              = PLAN_LIMITS[plan].obfuscations_mo
  const __current_utc_period   = new Date().toISOString().slice(0, 7)
  const __effective_used       = obf_period === __current_utc_period ? obf_count : 0

  // - stat-card descriptor: used count is the primary value; cap drives the ring + popover copy. - \\
  // - unlimited plans (Infinity cap) skip the ring and the popover swaps to an "unlimited" line.   - \\
  const __scripts_cap     = PLAN_LIMITS[plan].scripts
  const __projects_cap    = PLAN_LIMITS[plan].projects
  const __active_keys_cap = PLAN_LIMITS[plan].active_keys

  // - obfuscations used = the actual count consumed this UTC month (obf_count). unlimited plans STILL  - \\
  // - increment obf_count server-side, so show the real number — never hardcode 0 for Infinity caps.   - \\
  const __obf_used = __effective_used

  // - percentage helper. Infinity caps render at 0% (no ring shown anyway). - \\
  const __pct = (used: number, cap: number) =>
    cap === Infinity ? 0 : Math.min(100, Math.round((used / cap) * 100))

  // - human-readable formatter for big numbers in card values + popover copy. - \\
  const __fmt = (n: number) => n.toLocaleString()

  if (loading) return (
    <div className="space-y-5">
      <div className="flex items-center gap-2.5">
        <FolderOpen size={18} color="currentColor" className="text-foreground/50" />
        <span className="text-base font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>Projects</span>
      </div>
      <PageSkeleton />
    </div>
  )

  return (
    <div className="space-y-5">

      {/* - header - */}
      <div className="flex items-center gap-2.5">
        <FolderOpen size={18} color="currentColor" className="text-foreground/50" />
        <span className="text-base font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
          Projects
        </span>
      </div>

      {/* - stat cards — click any card → popover with remaining + cap copy. ProgressCircle on the - */}
      {/* - right of the value shows usage %; hidden on unlimited plans (Infinity cap).             - */}
      <div className={cn('grid gap-3', __preview_seed ? 'grid-cols-4' : 'grid-cols-2 xl:grid-cols-4')}>
        {([
          { id: 'scripts',     label: 'Scripts',           unit: 'scripts',           used: scripts_used,     cap: __scripts_cap,     accent: false },
          { id: 'active_keys', label: 'Active Keys',       unit: 'active keys',       used: active_keys_used, cap: __active_keys_cap, accent: true  },
          { id: 'obfuscation', label: 'Obfuscations Used', unit: 'obfuscations',      used: __obf_used,       cap: obf_limit,         accent: false },
          { id: 'projects',    label: 'Projects',          unit: 'projects',          used: projects_used,    cap: __projects_cap,    accent: false },
        ] as const).map(card => {

          const __unlimited = card.cap === Infinity
          const __remaining = __unlimited ? Infinity : Math.max(card.cap - card.used, 0)
          const __pct_value = __pct(card.used, card.cap)

          return (
            <Popover key={card.id}>
              <Popover.Trigger>
                <button
                  type     ="button"
                  aria-label={`${card.label} — show usage`}
                  className="w-full text-left rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
                >
                  <Card className={cn('relative overflow-hidden', card.accent && 'border-violet-500/20')}>
                    {card.accent && (
                      <div
                        className="absolute -top-8 -right-8 w-24 h-24 rounded-full pointer-events-none"
                        style={{ background: 'radial-gradient(circle, rgba(139,92,246,0.15) 0%, transparent 70%)' }}
                      />
                    )}
                    <Card.Content className="flex flex-col gap-2 px-3 py-3 items-start justify-start">
                      <span className="text-sm text-foreground/40">{card.label}</span>
                      <div className="flex items-center gap-3 w-full">
                        <span className={cn(
                          'text-[2rem] font-medium tracking-tight leading-none',
                          card.accent ? 'text-violet-300' : 'text-foreground',
                        )}>
                          {__fmt(card.used)}
                        </span>

                        {/* - right-side indicator. always present so all 4 cards balance: limited cards    - */}
                        {/* - show the ring with a clearly visible track (default theme one is too faint at  - */}
                        {/* - low percentages), unlimited cards show an ∞ glyph instead — communicates "no    - */}
                        {/* - cap" without faking a 0%-ring that misreads as "almost maxed".                  - */}
                        <div className="ml-auto flex items-center justify-center w-8 h-8 shrink-0">
                          {__unlimited ? (
                            <span
                              aria-label={`${card.label} — unlimited on your plan`}
                              className ={cn(
                                'text-[22px] leading-none font-light',
                                card.accent ? 'text-violet-300/70' : 'text-foreground/30',
                              )}
                            >
                              &infin;
                            </span>
                          ) : (
                            <ProgressCircle
                              aria-label={`${card.label} usage`}
                              color    ={card.accent ? 'accent' : 'success'}
                              value    ={__pct_value}
                              className="translate-y-px [&_circle:first-child]:stroke-foreground/15"
                            >
                              <ProgressCircle.Track>
                                <ProgressCircle.TrackCircle />
                                <ProgressCircle.FillCircle />
                              </ProgressCircle.Track>
                            </ProgressCircle>
                          )}
                        </div>
                      </div>
                    </Card.Content>
                  </Card>
                </button>
              </Popover.Trigger>
              <Popover.Content placement="bottom start" className="max-w-72">
                <Popover.Dialog>
                  <Popover.Heading className="text-[13px] font-medium text-foreground/85">
                    {__unlimited ? 'Unlimited' : 'Remaining'}
                  </Popover.Heading>
                  <p className="mt-1.5 text-[12.5px] text-foreground/55 leading-relaxed">
                    {__unlimited
                      ? `Your plan includes unlimited ${card.unit}. Use as many as you need.`
                      : <>
                          You have <span className="font-medium text-foreground/85">{__fmt(__remaining)}</span> {card.unit} remaining out of <span className="font-medium text-foreground/85">{__fmt(card.cap)}</span> on your plan
                          {__pct_value >= 90 && <span className="text-amber-300/90"> &middot; cap nearly reached</span>}
                          .
                        </>
                    }
                  </p>
                </Popover.Dialog>
              </Popover.Content>
            </Popover>
          )
        })}
      </div>

      {/* - empty state - */}
      {projects.length === 0 && (
        <Card>
          <Card.Content className="flex flex-col items-center justify-center gap-4 py-16">
            <div className="flex items-center justify-center w-12 h-12 rounded-2xl bg-foreground/[0.04]">
              <FolderOpen size={22} color="currentColor" className="text-foreground/20" />
            </div>
            <div className="text-center">
              <p className="text-sm font-medium text-foreground/50">No projects yet</p>
              <p className="text-xs text-foreground/25 mt-1">Create a project to start managing your scripts</p>
            </div>
            {can_manage_projects && <Button variant="primary" size="sm" onPress={() => router.push('/project')}>
              <Plus width={13} height={13} />
              Add Project
            </Button>}
          </Card.Content>
        </Card>
      )}

      {/* - project cards - */}
      {projects.map(project => (
        <Card key={project.id}>

            {/* - project header - */}
            <Card.Header>
              <div className="flex items-center justify-between w-full gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <Card.Title style={{ letterSpacing: '-0.3px' }}>{project.name}</Card.Title>
                    <ActiveSessionsChip count={project.active_sessions ?? 0} />
                  </div>
                  {project.created_at !== '—' && (
                    <Card.Description className="mt-0.5">Created {project.created_at}</Card.Description>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {can_manage_scripts && <Button variant="primary" size="sm" onPress={() => { set_add_project_uuid(project.uuid); add_script_state.open() }}>
                    <Plus width={13} height={13} />
                    Add Script
                  </Button>}
                  <Dropdown>
                    <Button isIconOnly variant="ghost" size="sm" aria-label="Project actions">
                      <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
                        <circle cx="3"   cy="7.5" r="1.3" fill="currentColor" opacity="0.45" />
                        <circle cx="7.5" cy="7.5" r="1.3" fill="currentColor" opacity="0.45" />
                        <circle cx="12"  cy="7.5" r="1.3" fill="currentColor" opacity="0.45" />
                      </svg>
                    </Button>
                    <Dropdown.Popover placement="bottom end">
                      <Dropdown.Menu onAction={key => {
                        if (key === 'detail')   { set_detail_project(project); project_detail_state.open() }
                        if (key === 'copy-uuid') navigator.clipboard.writeText(project.uuid).then(() => toast.success('Project ID copied')).catch(() => {})
                        if (key === 'edit')       router.push(`/project/${project.uuid}`)
                        if (key === 'delete')   { set_delete_project(project); delete_project_state.open() }
                      }}>
                        <Dropdown.Item id="detail"   textValue="Project Detail"><Label>Project Detail</Label></Dropdown.Item>
                        {can_manage_projects && <Dropdown.Item id="edit" textValue="Edit Project"><Label>Edit Project</Label></Dropdown.Item>}
                        <Dropdown.Section>
                          <Dropdown.Item id="copy-uuid" textValue="Copy Project ID">           <Label>Copy Project ID</Label>           </Dropdown.Item>
                          {can_manage_projects && <Dropdown.Item id="delete" textValue="Delete Project" variant="danger"><Label>Delete Project</Label></Dropdown.Item>}
                        </Dropdown.Section>
                      </Dropdown.Menu>
                    </Dropdown.Popover>
                  </Dropdown>
                </div>
              </div>
            </Card.Header>

          {/* - script table - */}
          {project.scripts.length === 0 ? (
              <Card.Content className="px-5 py-12 text-center">
                <p className="text-sm text-foreground/20">No scripts in this project.</p>
              </Card.Content>
            ) : (
              <Card.Content className="p-0">
                <Table className="[&_td]:py-2 [&_th]:py-2 [&_th]:font-normal">
                  <Table.ScrollContainer>
                    <Table.Content aria-label="Scripts">
                      <Table.Header>
                        <Table.Column id="script" isRowHeader>Script</Table.Column>
                        <Table.Column id="status"            >Status</Table.Column>
                        <Table.Column id="version"           >Version</Table.Column>
                        <Table.Column id="updated"           >Last Updated</Table.Column>
                        <Table.Column id="actions"           >{''}</Table.Column>
                      </Table.Header>
                      <Table.Body>
                        {project.scripts.map(script => (
                          <Table.Row key={script.id} id={script.id}>

                            {/* - script name + toggle + meta - */}
                            <Table.Cell>
                              <div className="flex items-center gap-3">
                                <Switch
                                  isSelected={script.status === 'active'}
                                  isDisabled={!can_manage_scripts || toggling_ids.has(script.uuid)}
                                  onChange  ={() => handle_toggle(project.uuid, script)}
                                >
                                  <Switch.Control>
                                    <Switch.Thumb />
                                  </Switch.Control>
                                </Switch>
                                <DocumentText size={16} color="currentColor" className="shrink-0 text-foreground/25" />
                                <div className="min-w-0">
                                  <p className="text-sm text-foreground/80 font-normal truncate" style={{ letterSpacing: '-0.2px' }}>
                                    {script.name}
                                  </p>
                                  {script.created_at !== '—' && (
                                    <p className="text-xs text-foreground/30 mt-0.5 whitespace-nowrap">Created {script.created_at}</p>
                                  )}
                                </div>
                              </div>
                            </Table.Cell>

                            {/* - status - */}
                            <Table.Cell>
                              <div className="flex items-center gap-2">
                                <ScriptStatusChip status={script.status} />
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
                            </Table.Cell>

                            {/* - version - */}
                            <Table.Cell>
                              <span className="text-sm text-foreground/50">{fmt_version(script.version)}</span>
                            </Table.Cell>

                            {/* - last updated - */}
                            <Table.Cell>
                              <span className="text-sm text-foreground/35 whitespace-nowrap">{script.updated_at}</span>
                            </Table.Cell>

                            {/* - actions - */}
                            <Table.Cell>
                              <Dropdown>
                                <Button isIconOnly variant="ghost" size="sm" aria-label="Script actions">
                                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                                    <circle cx="2.5"  cy="7" r="1.3" fill="currentColor" opacity="0.45" />
                                    <circle cx="7"    cy="7" r="1.3" fill="currentColor" opacity="0.45" />
                                    <circle cx="11.5" cy="7" r="1.3" fill="currentColor" opacity="0.45" />
                                  </svg>
                                </Button>
                                <Dropdown.Popover placement="bottom end">
                                  <Dropdown.Menu onAction={key => {
                                    if (key === 'detail') { set_detail_script({ script, project_uuid: project.uuid }); detail_modal_state.open() }
                                    if (key === 'edit')      set_edit_script({ script, project_uuid: project.uuid })
                                    if (key === 'versions')  router.push(`/versions/${project.uuid}/${script.uuid}`)
                                    if (key === 'copy-uuid') {
                                      if (navigator?.clipboard?.writeText) {
                                        navigator.clipboard.writeText(script.uuid).then(() => toast.success('Script ID copied')).catch(() => {})
                                      } else {
                                        const _el = document.createElement('textarea')
                                        _el.value = script.uuid
                                        _el.style.position = 'fixed'
                                        _el.style.opacity  = '0'
                                        document.body.appendChild(_el)
                                        _el.select()
                                        document.execCommand('copy')
                                        document.body.removeChild(_el)
                                        toast.success('Script ID copied')
                                      }
                                    }
                                    if (key === 'delete')   { set_delete_script({ script, project_uuid: project.uuid }); delete_script_state.open() }
                                    if (key === 'download')  handle_download(project.uuid, script)
                                  }}>
                                    <Dropdown.Item id="detail"   textValue="Script Detail">  <Label>Script Detail</Label>  </Dropdown.Item>
                                    {can_manage_scripts && <Dropdown.Item id="edit" textValue="Edit Script"><Label>Edit Script</Label></Dropdown.Item>}
                                    <Dropdown.Item id="versions" textValue="Version History"><Label>Version History</Label></Dropdown.Item>
                                    <Dropdown.Item id="download" textValue="Download Loader"><Label>Download Loader</Label></Dropdown.Item>
                                    <Dropdown.Section>
                                      <Dropdown.Item id="copy-uuid" textValue="Copy Script ID">             <Label>Copy Script ID</Label>             </Dropdown.Item>
                                      {can_manage_scripts && <Dropdown.Item id="delete" textValue="Delete Script" variant="danger"><Label>Delete Script</Label></Dropdown.Item>}
                                    </Dropdown.Section>
                                  </Dropdown.Menu>
                                </Dropdown.Popover>
                              </Dropdown>
                            </Table.Cell>

                          </Table.Row>
                        ))}
                      </Table.Body>
                    </Table.Content>
                  </Table.ScrollContainer>
                </Table>
              </Card.Content>
            )}

        </Card>
      ))}

      {/* - add project button — only when projects exist, empty state handles the zero case - */}
      {projects.length > 0 && can_manage_projects && (
        <div className="flex justify-center pt-1">
          <Button variant="primary" onPress={() => router.push('/project')} >
            <Plus width={13} height={13} />
            Add Project
          </Button>
        </div>
      )}

      {/* - downloading modal - */}
      <AppModal
        state          ={download_modal_state}
        title          ="Downloading Loader"
        icon           ={<DownloadMinimalistic size={18} color="currentColor" />}
        icon_class_name="bg-default/40 text-foreground/70"
        size           ="sm"
        dismissable    ={false}
        footer         ={<></>}
      >
        <div className="flex flex-col gap-3 py-1">
          <p className="text-sm text-foreground/60">
            Downloading <span className="text-foreground/90 font-medium">{downloading}</span>...
          </p>
          <ProgressBar aria-label="Download progress" value={dl_progress} minValue={0} maxValue={100}>
            <ProgressBar.Track>
              <ProgressBar.Fill />
            </ProgressBar.Track>
          </ProgressBar>
          <p className="text-xs text-foreground/40 tabular-nums">{Math.round(dl_progress)}%</p>
        </div>
      </AppModal>

      {/* - delete script modal - */}
      <AppModal
        state          ={delete_script_state}
        title          ={`Delete "${delete_script?.script.name ?? ''}"`}
        icon           ={<TrashBinTrash size={18} color="currentColor" />}
        icon_class_name="bg-danger/10 text-danger"
        size           ="sm"
        footer={
          <>
            <Button variant="secondary" onPress={() => { delete_script_state.close(); set_delete_script(null) }}>Cancel</Button>
            <Button variant="danger" isDisabled={deleting_script} onPress={handle_delete_script}>
              {deleting_script ? 'Deleting...' : 'Delete'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-foreground/50 leading-relaxed">
          This script will be permanently deleted and cannot be recovered. Make sure you have a backup.
        </p>
      </AppModal>

      {/* - delete project modal - */}
      <AppModal
        state          ={delete_project_state}
        title          ={`Delete "${delete_project?.name ?? ''}"`}
        icon           ={<TrashBinTrash size={18} color="currentColor" />}
        icon_class_name="bg-danger/10 text-danger"
        size           ="sm"
        footer={
          <>
            <Button variant="secondary" onPress={() => { delete_project_state.close(); set_delete_project(null) }}>Cancel</Button>
            <Button variant="danger" isDisabled={deleting_project} onPress={handle_delete_project}>
              {deleting_project ? 'Deleting...' : 'Delete'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-foreground/50 leading-relaxed">
          This project and all its scripts will be permanently deleted. This action cannot be undone.
        </p>
      </AppModal>

      {/* - edit script modal - */}
      <EditScriptModal
        plan        ={plan}
        script      ={edit_script?.script ?? null}
        project_uuid={edit_script?.project_uuid ?? null}
        on_close    ={() => set_edit_script(null)}
        on_saved    ={(updated) => {
          const p_uuid = edit_script!.project_uuid
          set_projects(prev => prev.map(p =>
            p.uuid !== p_uuid ? p : {
              ...p,
              scripts: p.scripts.map(s => s.uuid !== updated.uuid ? s : { ...updated, project_uuid_raw: p_uuid }),
            }
          ))
          set_edit_script(null)
          // - edit with a file change re-obfuscates → bumps obf_count. refresh counters so the UI stays in sync. - \\
          void refresh_account_details()
        }}
      />

      {/* - script detail modal - */}
      <ScriptDetailModal
        script      ={detail_script?.script ?? null}
        project_uuid={detail_script?.project_uuid ?? null}
        state       ={detail_modal_state}
      />

      {/* - project detail modal - */}
      <ProjectDetailModal
        project={detail_project}
        state  ={project_detail_state}
      />

      {/* - add script modal - */}
      <AddScriptModal
        plan        ={plan}
        project_uuid={add_project_uuid}
        state       ={add_script_state}
        on_created  ={() => {
          set_add_project_uuid(null)
          // - script create consumes one obfuscation slot + bumps scripts_count; refresh ALL counter   - \\
          // - state, not just projects, so the stat cards stay in sync without a full page reload.      - \\
          void refresh_account_details()
        }}
      />


    </div>
  )
}
