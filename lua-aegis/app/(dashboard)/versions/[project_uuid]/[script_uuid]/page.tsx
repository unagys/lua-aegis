'use client'

// - per-script Version History page — reached from the script's dropdown on /scripts (a redirect,    - \\
// - like the edit-project page; NOT a sidebar tab). shows ONE script's obfuscated-build snapshots     - \\
// - with restore/redo.                                                                                - \\
import { useState, useEffect, useCallback } from 'react'
import { useParams, useRouter }            from 'next/navigation'
import { History,
         DocumentText, Lock, Restart }     from '@solar-icons/react'
import { csrf_fetch }                      from '@/lib/utils'
import { plan_max_script_versions }        from '@/lib/plan_limits'
import { useSession }                      from '@/components/layout/layout_components'
import { Card }                            from '@hui-component/card'
import { Chip }                            from '@hui-component/chip'
import { Button }                          from '@hui-component/button'
import { Skeleton }                        from '@hui-component/skeleton'
import { AppModal, useOverlayState }       from '@hui-component/modal'
import { toast }                           from '@hui-component/toast'
import { VersionList }                     from './version_list'
import type { account_details_response,
              account_plan,
              script_version_item }        from '@/models'

// - raw version counter → dotted display (mirrors the scripts page fmt_version) - \\
function __fmt_version(v: string): string {

  const n = parseInt(v, 10)
  if (isNaN(n)) return v
  return `v${String(n).padStart(4, '0').split('').join('.')}`

}

/**
 * @description per-script version history. resolves the script name + plan from account-details, lists
 *   the script's snapshots, and restores a chosen one (append-only).
 * @returns {JSX.Element}
 */
export default function ScriptVersionsPage() {

  const params = useParams()
  const router = useRouter()
  const { user } = useSession()

  const project_uuid = typeof params.project_uuid === 'string' ? params.project_uuid : ''
  const script_uuid  = typeof params.script_uuid  === 'string' ? params.script_uuid  : ''

  const [plan,           set_plan]           = useState<account_plan>('free')
  const [script_name,    set_script_name]    = useState<string>('')
  const [script_version, set_script_version] = useState<string>('')
  const [not_found,      set_not_found]      = useState(false)
  const [meta_loading,   set_meta_loading]   = useState(true)

  const [versions,         set_versions]         = useState<script_version_item[] | undefined>(undefined)
  const [versions_loading, set_versions_loading] = useState(true)

  const [restore_target, set_restore_target] = useState<script_version_item | null>(null)
  const [restoring,      set_restoring]      = useState(false)
  const restore_state = useOverlayState()

  const cap = plan_max_script_versions(plan)

  // - resolve plan + script name/version from account-details (also confirms the script is the owner's). - \\
  useEffect(() => {
    if (!user?.sub || !project_uuid || !script_uuid) return
    const controller = new AbortController()
    ;(async () => {
      try {
        const res = await fetch(`/api/v3/accounts/${user.sub}/details?ignore=analytics`, { signal: controller.signal })
        const env = await res.json() as { success: boolean; data: account_details_response }
        if (controller.signal.aborted) return
        if (env.success && env.data) {
          set_plan(env.data.account?.plan ?? 'free')
          const scr = env.data.projects.find(p => p.uuid === project_uuid)?.scripts.find(s => s.uuid === script_uuid)
          if (scr) {
            set_script_name(scr.name)
            set_script_version(scr.version)
          } else {
            set_not_found(true)
          }
        }
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') console.error(err)
      } finally {
        if (!controller.signal.aborted) set_meta_loading(false)
      }
    })()
    return () => controller.abort()
  }, [user?.sub, project_uuid, script_uuid])

  const load_versions = useCallback(async () => {
    set_versions_loading(true)
    try {
      const res  = await csrf_fetch(`/api/v3/projects/${project_uuid}/scripts/${script_uuid}/versions`)
      const json = await res.json()
      if (json.success)            set_versions(json.data.versions as script_version_item[])
      else if (res.status === 404) set_not_found(true)
      else                         toast.danger(json.error ?? 'Failed to load versions')
    } catch {
      toast.danger('Network error')
    } finally {
      set_versions_loading(false)
    }
  }, [project_uuid, script_uuid])

  useEffect(() => {
    if (!project_uuid || !script_uuid) return
    void load_versions()
  }, [project_uuid, script_uuid, load_versions])

  const handle_restore = async () => {
    if (!restore_target) return
    set_restoring(true)
    try {
      const res  = await csrf_fetch(`/api/v3/projects/${project_uuid}/scripts/${script_uuid}/versions/${restore_target.id}/restore`, { method: 'POST' })
      const json = await res.json()
      if (!json.success) {
        toast.danger(json.error ?? 'Failed to restore version')
        return
      }
      toast.success('Version restored')
      restore_state.close()
      set_restore_target(null)
      await load_versions()
    } catch {
      toast.danger('Network error')
    } finally {
      set_restoring(false)
    }
  }

  const __header = (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <History size={18} color="currentColor" className="text-foreground/50 shrink-0" />
          <span className="text-base font-medium text-foreground/80 truncate" style={{ letterSpacing: '-0.3px' }}>
            Version History
          </span>
          {script_name && (
            <span className="text-sm text-foreground/35 truncate">
              · {script_name} <span className="text-foreground/25">{__fmt_version(script_version)}</span>
            </span>
          )}
        </div>
        {!meta_loading && cap > 0 && versions !== undefined && (
          <Chip color="default" variant="soft" size="md">{versions.length}/{cap} versions</Chip>
        )}
      </div>
      <p className="text-[13px] text-foreground/45 leading-relaxed">
        Restore a previous obfuscated build of this script. Restoring keeps your current build in history so you can switch back.
      </p>
    </div>
  )

  if (meta_loading) return (
    <div className="w-full space-y-6">
      {__header}
      <Card>
        <Card.Content className="p-5 space-y-3">
          {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-10 w-full rounded-xl" />)}
        </Card.Content>
      </Card>
    </div>
  )

  if (not_found) return (
    <div className="w-full space-y-6">
      {__header}
      <Card>
        <Card.Content className="flex flex-col items-center justify-center gap-4 py-16">
          <div className="flex items-center justify-center w-12 h-12 rounded-2xl bg-foreground/[0.04]">
            <DocumentText size={22} color="currentColor" className="text-foreground/20" />
          </div>
          <div className="text-center">
            <p className="text-sm font-medium text-foreground/50">Script not found</p>
            <p className="text-xs text-foreground/25 mt-1">It may have been deleted, or it doesn&apos;t belong to your account.</p>
          </div>
          <Button variant="secondary" size="sm" onPress={() => router.push('/scripts')}>Back to Projects</Button>
        </Card.Content>
      </Card>
    </div>
  )

  if (cap <= 0) return (
    <div className="w-full space-y-6">
      {__header}
      <Card>
        <Card.Content className="flex flex-col items-center justify-center gap-4 py-16">
          <div className="flex items-center justify-center w-12 h-12 rounded-2xl bg-foreground/[0.04]">
            <Lock size={22} color="currentColor" className="text-foreground/20" />
          </div>
          <div className="text-center">
            <p className="text-sm font-medium text-foreground/50">Version history is a paid feature</p>
            <p className="text-xs text-foreground/25 mt-1">Upgrade your plan to keep and restore previous versions of your scripts.</p>
          </div>
        </Card.Content>
      </Card>
    </div>
  )

  return (
    <div className="w-full space-y-6">
      {__header}

      <Card>
        <Card.Content className="px-3 py-2">
          <VersionList
            versions  ={versions}
            loading   ={versions_loading}
            on_restore={(v) => { set_restore_target(v); restore_state.open() }}
          />
        </Card.Content>
      </Card>

      {/* - restore confirm modal - */}
      <AppModal
        state          ={restore_state}
        title          ={restore_target ? `Restore Version ${restore_target.version_seq}?` : 'Restore version'}
        icon           ={<Restart size={18} color="currentColor" />}
        icon_class_name="bg-default/40 text-foreground/70"
        size           ="sm"
        footer={
          <>
            <Button variant="secondary" onPress={() => { restore_state.close(); set_restore_target(null) }}>Cancel</Button>
            <Button variant="primary" isDisabled={restoring} onPress={handle_restore}>
              {restoring ? 'Restoring...' : 'Restore'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-foreground/50 leading-relaxed">
          This re-publishes that build as the current version of your script. Your live settings stay the same,
          and the version you&apos;re on now is kept in history so you can switch back anytime.
        </p>
      </AppModal>

    </div>
  )

}
