'use client'

// - project editor layout — single fetch + state lives here so navigating between sections preserves    - \\
// - in-progress edits and skips the loading flash. header (project name + Save) renders once; only the   - \\
// - section content (children) slides between routes (animation owned by [section]/template.tsx).         - \\
import { createContext,
         useCallback,
         useContext,
         useEffect,
         useState,
         type ReactNode }    from 'react'
import { useParams }         from 'next/navigation'
import { FolderOpen,
         CheckCircle }       from '@solar-icons/react'
import { csrf_fetch }        from '@/lib/utils'
import { Button }            from '@hui-component/button'
import { toast }             from '@hui-component/toast'
import type { account_project } from '@/models'

// !!! TYPES !!! \\

export interface project_config {
  name       : string
  description: string
}

export interface script_config {
  instance_limit       : number
  roblox_account_limit : number
  allow_hwid_reset     : boolean
  allow_hwid_sharing   : boolean
  allow_multiple_keys  : boolean
  hwid_reset_cooldown  : number
  hwidless_keys        : boolean
  delete_expired_keys  : boolean
}

export interface webhook_config {
  execution_logs: string
  alert_logs    : string
  script_deploy : string
}

interface project_ctx_value {
  uuid             : string
  loading          : boolean
  proj_config      : project_config
  set_proj_config  : React.Dispatch<React.SetStateAction<project_config>>
  script_cfg       : script_config
  set_script_cfg   : React.Dispatch<React.SetStateAction<script_config>>
  webhooks         : webhook_config
  set_webhooks     : React.Dispatch<React.SetStateAction<webhook_config>>
  halo_enabled     : boolean
  set_halo_enabled : React.Dispatch<React.SetStateAction<boolean>>
}

const __ctx = createContext<project_ctx_value | null>(null)

/**
 * @description hook for section pages to read shared project state. throws if used outside the layout.
 * @returns {project_ctx_value}
 */
export function useProjectCtx(): project_ctx_value {
  const v = useContext(__ctx)
  if (!v) throw new Error('useProjectCtx must be used inside the project editor layout')
  return v
}

// !!! LAYOUT !!! \\

export default function ProjectLayout({ children }: { children: ReactNode }) {

  const params = useParams()
  const uuid   = typeof params.uuid === 'string' ? params.uuid : ''

  const [saving,  set_saving]  = useState(false)
  const [saved,   set_saved]   = useState(false)
  const [loading, set_loading] = useState(true)

  const [proj_config, set_proj_config] = useState<project_config>({
    name       : '',
    description: '',
  })

  const [script_cfg, set_script_cfg] = useState<script_config>({
    instance_limit      : 10,
    roblox_account_limit: 1,
    allow_hwid_reset    : true,
    allow_hwid_sharing  : false,
    allow_multiple_keys : false,
    hwid_reset_cooldown : 24,
    hwidless_keys       : false,
    delete_expired_keys : false,
  })

  const [webhooks, set_webhooks] = useState<webhook_config>({
    execution_logs: '',
    alert_logs    : '',
    script_deploy : '',
  })

  const [halo_enabled, set_halo_enabled] = useState(false)

  // - one-shot fetch on mount. layout persists across section nav so this doesn't re-run on every tab. - \\
  useEffect(() => {
    if (!uuid) return
    fetch(`/api/v3/projects/${uuid}`)
      .then(r => r.json())
      .then((res: { success: boolean; data?: { project: account_project } }) => {
        if (!res.success || !res.data) return
        const p  = res.data.project
        const s  = p.settings
        set_proj_config({ name: p.name, description: p.desc })
        set_script_cfg({
          instance_limit      : s.instance_limit,
          roblox_account_limit: s.rbx_account_limit,
          allow_hwid_reset    : s.allow_hwid_reset,
          allow_hwid_sharing  : s.allow_hwid_cloned_keys,
          allow_multiple_keys : s.allow_multiple_keys,
          hwid_reset_cooldown : s.hwid_reset_cd,
          hwidless_keys       : s.hwidless,
          delete_expired_keys : s.delete_expired_keys,
        })
        set_webhooks({
          execution_logs: s.exec_logs_wh      ?? '',
          alert_logs    : s.alert_logs_wh     ?? '',
          script_deploy : s.on_deploy_logs_wh ?? '',
        })
      })
      .catch(() => {})
      .finally(() => set_loading(false))
  }, [uuid])

  const handle_save = useCallback(async () => {
    set_saving(true)
    try {
      const res  = await csrf_fetch(`/api/v3/projects/${uuid}`, {
        method : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({
          name                  : proj_config.name.trim(),
          description           : proj_config.description.trim() || null,
          instance_limit        : script_cfg.instance_limit,
          rbx_account_limit     : script_cfg.roblox_account_limit,
          hwid_reset_cd_h       : script_cfg.hwid_reset_cooldown,
          allow_hwid_reset      : script_cfg.allow_hwid_reset,
          allow_hwid_cloned_keys: script_cfg.allow_hwid_sharing,
          allow_multiple_keys   : script_cfg.allow_multiple_keys,
          hwidless              : script_cfg.hwidless_keys,
          delete_expired_keys   : script_cfg.delete_expired_keys,
          exec_logs_wh          : webhooks.execution_logs,
          alert_logs_wh         : webhooks.alert_logs,
          deploy_logs_wh        : webhooks.script_deploy,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        toast.danger(json.error ?? 'Failed to save changes')
        return
      }
      set_saved(true)
      setTimeout(() => set_saved(false), 2000)
    } catch {
      toast.danger('Something went wrong. Please try again.')
    } finally {
      set_saving(false)
    }
  }, [uuid, proj_config, script_cfg, webhooks])

  if (loading) return (
    <div className="w-full space-y-5 animate-pulse">
      <div className="flex items-center gap-2.5">
        <div className="w-5 h-5 rounded-md bg-foreground/[0.05]" />
        <div className="h-5 w-40 rounded-md bg-foreground/[0.05]" />
      </div>
      <div className="h-3 w-full max-w-md rounded-md bg-foreground/[0.03]" />
      <div className="h-48 w-full rounded-xl bg-foreground/[0.03]" />
    </div>
  )

  return (
    <__ctx.Provider
      value={{
        uuid, loading,
        proj_config, set_proj_config,
        script_cfg, set_script_cfg,
        webhooks, set_webhooks,
        halo_enabled, set_halo_enabled,
      }}
    >
      <div className="w-full space-y-6">

        {/* - HEADER (static across section nav) - */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <FolderOpen size={18} color="currentColor" className="text-foreground/50" weight="Bold" />
              <span className="text-base font-medium text-foreground/80 truncate" style={{ letterSpacing: '-0.3px' }}>
                {proj_config.name || 'Project'}
              </span>
            </div>
            <Button
              variant   ="primary"
              size      ="sm"
              isDisabled={saving}
              onPress   ={handle_save}
            >
              {saved  ? <><CheckCircle size={13} color="currentColor" /> Saved</>
                      : saving ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
          <p className="text-[13px] text-foreground/45 leading-relaxed">
            {proj_config.description?.trim()
              ? proj_config.description
              : 'Configure your project, scripts, webhooks, and Halo Functions.'}
          </p>
        </div>

        {/* - SECTION CONTENT (animated per nav by [section]/template.tsx) - */}
        {children}

      </div>
    </__ctx.Provider>
  )
}
