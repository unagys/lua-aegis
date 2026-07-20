'use client'

import { useCallback, useEffect,
         useRef, useState }                  from 'react'
import { csrf_fetch, cn }                     from '@/lib/utils'
import { workspace_permissions }              from '@/models'
import type { project_list_item,
              workspace_activity_event,
              workspace_membership,
              workspace_permission,
              workspace_scope }               from '@/models'
import { Modal as HuiModal,
         useOverlayState }                    from '@hui-component/modal'
import { Button, LoadingButton }              from '@hui-component/button'
import { Checkbox }                           from '@hui-component/checkbox'
import { Skeleton }                           from '@hui-component/skeleton'
import { toast }                              from '@hui-component/toast'
import { Xmark }                              from '@gravity-ui/icons'
import { Camera, Pen2, CheckCircle, Letter,
         Calendar, FolderWithFiles,
         ShieldKeyhole, TrashBinMinimalistic,
         History }                            from '@solar-icons/react'
import { MemberStatusBadge }                  from './member_status_badge'
import { __permission_labels, __checkbox_control,
         __segmented_wrap, __activity_labels,
         relative_time }                      from './_collab_shared'

type detail_tab = 'overview' | 'activity' | 'manage'

interface team_detail_modal_props {
  state     : ReturnType<typeof useOverlayState>
  member    : workspace_membership | null
  projects  : project_list_item[]
  on_changed: () => void | Promise<void>
}

// - downscale + centre-crop a picked image to a 256² webp so the owner-set member avatar stays tiny (the - \\
// - endpoint caps at 512 KB). mirrors the account avatar editor's export, minus the interactive crop.     - \\
const __avatar_px = 256

async function __to_square_webp(file: File): Promise<Blob | null> {

  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload  = () => resolve(el)
      el.onerror = () => reject(new Error('decode failed'))
      el.src     = url
    })
    const side  = Math.min(img.naturalWidth, img.naturalHeight)
    const sx    = (img.naturalWidth  - side) / 2
    const sy    = (img.naturalHeight - side) / 2
    const canvas = document.createElement('canvas')
    canvas.width = __avatar_px
    canvas.height = __avatar_px
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(img, sx, sy, side, side, 0, 0, __avatar_px, __avatar_px)
    return await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.8))
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }

}

/**
 * @description underline tab button matching the /users detail-modal pattern.
 */
function TabButton({ id, label, active, count, on_click }: {
  id: detail_tab; label: string; active: boolean; count?: number; on_click: (id: detail_tab) => void
}) {
  return (
    <button
      key     ={id}
      onClick ={() => on_click(id)}
      className={cn(
        'relative text-[13px] px-4 py-2.5 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0',
        'after:absolute after:bottom-0 after:inset-x-0 after:h-[1.5px] after:transition-colors',
        active
          ? 'text-foreground/80 after:bg-foreground/60'
          : 'text-foreground/35 after:bg-transparent hover:text-foreground/55',
      )}
    >
      {label}
      {count != null && count > 0 && (
        <span className="text-[10px] rounded-full px-1.5 py-px bg-success-soft-hover text-success">{count}</span>
      )}
    </button>
  )
}

/**
 * @description info row for the overview tab — icon + label on the left, value on the right.
 */
function InfoRow({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-4 px-5 py-2.5">
      <div className="flex items-center gap-2.5 w-36 shrink-0">
        <span className="text-foreground/35">{icon}</span>
        <span className="text-[13px] text-foreground/40">{label}</span>
      </div>
      <div className="text-[13px] text-foreground/75 min-w-0 truncate">{children}</div>
    </div>
  )
}

/**
 * @description team member detail — editable workspace avatar + nickname, overview, activity feed, and
 *   an owner-only manage tab (scope, permissions, revoke). owner-only surface (the page gates it).
 * @param {team_detail_modal_props} props
 * @returns {JSX.Element}
 */
export function TeamDetailModal({ state, member, projects, on_changed }: team_detail_modal_props) {

  const [tab, set_tab] = useState<detail_tab>('overview')

  // - name override edit - \\
  const [editing_name, set_editing_name] = useState(false)
  const [name_draft,   set_name_draft]   = useState('')
  const [name_busy,    set_name_busy]    = useState(false)

  // - avatar upload - \\
  const [avatar_busy, set_avatar_busy]   = useState(false)
  const file_ref = useRef<HTMLInputElement | null>(null)

  // - activity feed - \\
  const [events,        set_events]        = useState<workspace_activity_event[]>([])
  const [events_loaded, set_events_loaded] = useState(false)
  const [events_loading, set_events_loading] = useState(false)

  // - manage tab - \\
  const [scope,       set_scope]       = useState<workspace_scope>('account')
  const [proj_ids,    set_proj_ids]    = useState<string[]>([])
  const [perms,       set_perms]       = useState<workspace_permission[]>([])
  const [save_busy,   set_save_busy]   = useState(false)
  const [revoke_busy, set_revoke_busy] = useState(false)

  // - hydrate local state whenever a new member opens the modal. - \\
  useEffect(() => {
    if (!state.isOpen || !member) return
    set_tab('overview')
    set_editing_name(false)
    set_name_draft(member.display_name ?? '')
    set_events([])
    set_events_loaded(false)
    set_scope(member.scope_type)
    set_proj_ids(member.project_ids)
    set_perms(member.permissions)
  }, [state.isOpen, member])

  // - lazy-load activity the first time its tab is opened. - \\
  useEffect(() => {
    if (tab !== 'activity' || !member || events_loaded) return
    set_events_loading(true)
    fetch(`/api/v3/workspaces/members/${member.id}/activity`)
      .then(r => r.ok ? r.json() : null)
      .then(j => { if (j?.success) set_events((j.data?.events ?? []) as workspace_activity_event[]) })
      .catch(() => {})
      .finally(() => { set_events_loaded(true); set_events_loading(false) })
  }, [tab, member, events_loaded])

  const save_name = async (): Promise<void> => {
    if (!member || name_busy) return
    set_name_busy(true)
    try {
      const res  = await csrf_fetch(`/api/v3/workspaces/members/${member.id}/profile`, {
        method : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ display_name: name_draft.trim() }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) { toast.danger(json?.error ?? 'Could not update the name'); return }
      toast.success('Member name updated')
      set_editing_name(false)
      await on_changed()
    } catch {
      toast.danger('Network error — please try again')
    } finally {
      set_name_busy(false)
    }
  }

  const on_pick_avatar = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !member) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { toast.danger('Use a PNG, JPEG or WebP image'); return }
    set_avatar_busy(true)
    try {
      const blob = await __to_square_webp(file)
      if (!blob) { toast.danger('Could not process that image'); return }
      const fd = new FormData()
      fd.append('file', blob, 'avatar.webp')
      const res  = await csrf_fetch(`/api/v3/workspaces/members/${member.id}/avatar`, { method: 'POST', body: fd })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) { toast.danger(json?.error ?? 'Could not save the avatar'); return }
      toast.success('Avatar updated')
      await on_changed()
    } catch {
      toast.danger('Network error — please try again')
    } finally {
      set_avatar_busy(false)
    }
  }

  const reset_avatar = async (): Promise<void> => {
    if (!member || avatar_busy) return
    set_avatar_busy(true)
    try {
      const res  = await csrf_fetch(`/api/v3/workspaces/members/${member.id}/avatar`, { method: 'DELETE' })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) { toast.danger(json?.error ?? 'Could not reset the avatar'); return }
      toast.success('Avatar reset')
      await on_changed()
    } catch {
      toast.danger('Network error — please try again')
    } finally {
      set_avatar_busy(false)
    }
  }

  const toggle_perm = (permission: workspace_permission): void => {
    set_perms(current => current.includes(permission)
      ? current.filter(item => item !== permission)
      : [...current, permission])
  }
  const toggle_proj = (project_id: string): void => {
    set_proj_ids(current => current.includes(project_id)
      ? current.filter(item => item !== project_id)
      : [...current, project_id])
  }

  const __save_valid = perms.length > 0 && (scope === 'account' || proj_ids.length > 0)

  const save_access = async (): Promise<void> => {
    if (!member || !__save_valid || save_busy) return
    set_save_busy(true)
    try {
      const res  = await csrf_fetch(`/api/v3/workspaces/members/${member.id}`, {
        method : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ scope_type: scope, project_ids: proj_ids, permissions: perms }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) { toast.danger(json?.error ?? 'Could not update access'); return }
      toast.success('Member access updated')
      await on_changed()
    } catch {
      toast.danger('Network error — please try again')
    } finally {
      set_save_busy(false)
    }
  }

  const revoke = async (): Promise<void> => {
    if (!member || revoke_busy) return
    set_revoke_busy(true)
    try {
      const res  = await csrf_fetch(`/api/v3/workspaces/members/${member.id}`, { method: 'DELETE' })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) { toast.danger(json?.error ?? 'Could not revoke access'); return }
      toast.success('Member access revoked')
      await on_changed()
      state.close()
    } catch {
      toast.danger('Network error — please try again')
    } finally {
      set_revoke_busy(false)
    }
  }

  const joined_date = useCallback((iso: string) =>
    new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }), [])

  return (
    <HuiModal state={state}>
      <HuiModal.Backdrop isDismissable>
        <HuiModal.Container placement="center">
          <HuiModal.Dialog className="!p-0 overflow-hidden liquid-glass-border sm:!max-w-[520px] max-h-[calc(100dvh-2rem)] sm:max-h-[640px] flex flex-col">
            {member && (
              <div className="flex flex-col relative flex-1 min-h-0">

                <Button
                  isIconOnly variant="ghost" size="sm" aria-label="Close" onPress={state.close}
                  className="absolute top-3 right-3 z-20 bg-default/40 backdrop-blur-md hover:bg-default/65 liquid-glass-border"
                >
                  <Xmark />
                </Button>

                {/* header: editable avatar + identity */}
                <div className="px-5 pt-5 pb-4 flex items-center gap-4">
                  <div className="relative shrink-0">
                    <button
                      type      ="button"
                      onClick   ={() => file_ref.current?.click()}
                      aria-label="Change avatar"
                      className ="relative size-16 rounded-2xl overflow-hidden bg-foreground/[0.06] group/avatar block"
                      disabled  ={avatar_busy}
                    >
                      <img src={member.avatar_url} alt="" className="w-full h-full object-cover" />
                      <div className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 group-hover/avatar:opacity-100 transition-opacity">
                        <Camera size={16} color="white" weight="Bold" />
                      </div>
                    </button>
                    <input ref={file_ref} type="file" accept="image/png,image/jpeg,image/webp" onChange={on_pick_avatar} className="hidden" />
                  </div>

                  <div className="min-w-0 flex-1 pr-8">
                    {editing_name ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          value      ={name_draft}
                          onChange   ={e => set_name_draft(e.target.value)}
                          onKeyDown  ={e => { if (e.key === 'Enter') void save_name() }}
                          placeholder={member.member_name}
                          maxLength  ={40}
                          autoFocus
                          className  ="min-w-0 flex-1 rounded-lg border border-foreground/15 bg-foreground/[0.05] px-2 py-1 text-[15px] text-foreground/90 outline-none"
                        />
                        <Button isIconOnly size="sm" variant="secondary" isDisabled={name_busy} onPress={() => void save_name()} aria-label="Save name">
                          <CheckCircle size={14} color="currentColor" weight="Bold" />
                        </Button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <p className="text-[17px] font-normal text-foreground/95 truncate leading-tight" style={{ letterSpacing: '-0.2px' }}>
                          {member.display_name ?? member.member_name}
                        </p>
                        <button type="button" onClick={() => { set_name_draft(member.display_name ?? ''); set_editing_name(true) }} aria-label="Edit name" className="text-foreground/30 hover:text-foreground/60 transition-colors shrink-0">
                          <Pen2 size={13} color="currentColor" weight="Bold" />
                        </button>
                        <MemberStatusBadge status="active" />
                      </div>
                    )}
                    <p className="text-[13px] text-foreground/35 truncate mt-0.5">{member.member_email ?? member.member_name}</p>
                    {member.display_name != null && (
                      <button type="button" onClick={() => void reset_avatar()} disabled={avatar_busy} className="text-[11px] text-foreground/25 hover:text-foreground/45 transition-colors mt-1">
                        Reset avatar to default
                      </button>
                    )}
                  </div>
                </div>

                {/* tab bar */}
                <div className="relative">
                  <div className="absolute bottom-0 inset-x-0 h-px bg-separator pointer-events-none" />
                  <div className="flex overflow-x-auto overflow-y-hidden scrollbar-hide px-4 gap-0.5">
                    <TabButton id="overview" label="Overview" active={tab === 'overview'} on_click={set_tab} />
                    <TabButton id="activity" label="Activity" active={tab === 'activity'} count={events_loaded ? events.length : undefined} on_click={set_tab} />
                    <TabButton id="manage"   label="Manage"   active={tab === 'manage'}   on_click={set_tab} />
                  </div>
                </div>

                {/* tab content */}
                <div className="overflow-y-auto" style={{ maxHeight: 'min(420px, calc(100dvh - 260px))' }}>

                  {tab === 'overview' && (
                    <div className="divide-y divide-separator py-1">
                      <InfoRow icon={<Letter size={15} color="currentColor" weight="Bold" />} label="Email">{member.member_email ?? '—'}</InfoRow>
                      <InfoRow icon={<Calendar size={15} color="currentColor" weight="Bold" />} label="Joined">{joined_date(member.created_at)}</InfoRow>
                      <InfoRow icon={<FolderWithFiles size={15} color="currentColor" weight="Bold" />} label="Scope">{member.scope_type === 'account' ? 'Entire workspace' : `${member.project_ids.length} projects`}</InfoRow>
                      <InfoRow icon={<ShieldKeyhole size={15} color="currentColor" weight="Bold" />} label="Permissions">{member.permissions.length} granted</InfoRow>
                    </div>
                  )}

                  {tab === 'activity' && (
                    <div className="px-2 py-2">
                      {events_loading ? (
                        <div className="space-y-2 px-3 py-2">
                          {[0, 1, 2].map(i => <Skeleton key={i} className="h-9 w-full rounded-xl" />)}
                        </div>
                      ) : events.length === 0 ? (
                        <p className="px-5 py-12 text-center text-[13px] text-foreground/30">No activity yet.</p>
                      ) : (
                        <div className="space-y-1">
                          {events.map(event => (
                            <div key={event.id} className="flex items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-foreground/[0.03]">
                              <span className="text-foreground/30 shrink-0"><History size={15} color="currentColor" weight="Bold" /></span>
                              <div className="min-w-0 flex-1">
                                <p className="text-[13px] text-foreground/75 truncate">
                                  {__activity_labels[event.action] ?? event.action}
                                  {event.target_label && <span className="text-foreground/45"> · {event.target_label}</span>}
                                </p>
                              </div>
                              <span className="text-[11px] text-foreground/30 shrink-0">{relative_time(event.created_at)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {tab === 'manage' && (
                    <div className="px-5 py-4 space-y-5">
                      <div>
                        <p className="mb-2 text-[12px] font-medium text-foreground/55">Scope</p>
                        <div className={__segmented_wrap}>
                          <Button size="sm" variant={scope === 'account' ? 'secondary' : 'ghost'} onPress={() => set_scope('account')}>Entire workspace</Button>
                          <Button size="sm" variant={scope === 'projects' ? 'secondary' : 'ghost'} onPress={() => set_scope('projects')}>Selected projects</Button>
                        </div>
                        {scope === 'projects' && (
                          <div className="mt-3 grid gap-2 sm:grid-cols-2">
                            {projects.map(project => (
                              <Checkbox key={project.id} isSelected={proj_ids.includes(project.id)} onChange={() => toggle_proj(project.id)}>
                                <Checkbox.Control className={__checkbox_control}><Checkbox.Indicator /></Checkbox.Control>
                                <Checkbox.Content>{project.name}</Checkbox.Content>
                              </Checkbox>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <p className="mb-2 text-[12px] font-medium text-foreground/55">Permissions</p>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {workspace_permissions.map(permission => (
                            <Checkbox key={permission} isSelected={perms.includes(permission)} onChange={() => toggle_perm(permission)}>
                              <Checkbox.Control className={__checkbox_control}><Checkbox.Indicator /></Checkbox.Control>
                              <Checkbox.Content>{__permission_labels[permission]}</Checkbox.Content>
                            </Checkbox>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        <Button variant="danger-soft" size="sm" isDisabled={revoke_busy} onPress={() => void revoke()}>
                          <TrashBinMinimalistic size={14} color="currentColor" weight="Bold" />
                          {revoke_busy ? 'Revoking...' : 'Revoke access'}
                        </Button>
                        <div className="flex-1" />
                        <LoadingButton variant="primary" size="sm" is_pending={save_busy} isDisabled={!__save_valid} onPress={() => void save_access()}>
                          Save access
                        </LoadingButton>
                      </div>
                    </div>
                  )}

                </div>

              </div>
            )}
          </HuiModal.Dialog>
        </HuiModal.Container>
      </HuiModal.Backdrop>
    </HuiModal>
  )

}
