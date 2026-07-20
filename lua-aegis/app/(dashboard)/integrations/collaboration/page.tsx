'use client'

import { useCallback, useEffect,
         useMemo, useState }                 from 'react'
import { cn, csrf_fetch }                     from '@/lib/utils'
import { useWorkspace }                       from '@/components/layout/workspace_provider'
import { workspace_invitation_status_of }     from '@/models'
import type { project_list_item,
              workspace_invitation,
              workspace_membership,
              workspace_seat_usage }          from '@/models'

import { Card }                               from '@hui-component/card'
import { Button, LoadingButton }              from '@hui-component/button'
import { Chip }                               from '@hui-component/chip'
import { Skeleton }                           from '@hui-component/skeleton'
import { useOverlayState }                    from '@hui-component/modal'
import { toast }                              from '@hui-component/toast'
import { UsersGroupRounded, Restart,
         TrashBinMinimalistic, Letter }       from '@solar-icons/react'

import { MemberStatusBadge,
         type collab_status }                 from './elements/member_status_badge'
import { AddTeamModal }                       from './elements/add_team_modal'
import { TeamDetailModal }                    from './elements/team_detail_modal'

type collab_tab = 'joined' | 'waiting' | 'declined'

interface collaboration_state {
  members    : workspace_membership[]
  invitations: workspace_invitation[]
  seats      : workspace_seat_usage | null
  projects   : project_list_item[]
}

/**
 * @description owner-only collaboration hub — Add team modal, Joined / Waiting / Declined tabs, and a
 *   team-detail modal (editable avatar + name, activity log, access management). mirrors the /users tab.
 * @returns {JSX.Element}
 */
export default function CollaborationPage() {

  const { active, workspaces, load_error,
          is_loading: workspace_loading,
          is_switching, switch_to } = useWorkspace()

  const [state, set_state]       = useState<collaboration_state>({ members: [], invitations: [], seats: null, projects: [] })
  const [is_loading, set_loading] = useState(true)
  const [tab, set_tab]           = useState<collab_tab>('joined')
  const [busy_id, set_busy_id]   = useState<string | null>(null)
  const [detail_member, set_detail_member] = useState<workspace_membership | null>(null)

  const add_state    = useOverlayState()
  const detail_state = useOverlayState()

  const load = useCallback(async () => {
    if (!active?.is_owner) { set_loading(false); return }
    set_loading(true)
    try {
      const [members_res, invitations_res, projects_res] = await Promise.all([
        fetch('/api/v3/workspaces/members'),
        fetch('/api/v3/workspaces/invitations'),
        fetch('/api/v3/projects'),
      ])
      const [members_json, invitations_json, projects_json] = await Promise.all([
        members_res.json().catch(() => null),
        invitations_res.json().catch(() => null),
        projects_res.json().catch(() => null),
      ])
      if (!members_res.ok || !invitations_res.ok || !projects_res.ok) {
        toast.danger(members_json?.error ?? invitations_json?.error ?? 'Collaboration data could not be loaded.')
        return
      }
      set_state({
        members    : members_json?.data?.members ?? [],
        seats      : members_json?.data?.seats ?? null,
        invitations: invitations_json?.data?.invitations ?? [],
        projects   : projects_json?.data?.projects ?? [],
      })
    } finally {
      set_loading(false)
    }
  }, [active?.is_owner])

  useEffect(() => { void load() }, [load])

  // - keep the open detail modal in sync with refetched member data (avatar/name/access changes). - \\
  useEffect(() => {
    if (!detail_member) return
    const fresh = state.members.find(m => m.id === detail_member.id)
    if (fresh && fresh !== detail_member) set_detail_member(fresh)
  }, [state.members, detail_member])

  const waiting = useMemo(() =>
    state.invitations.filter(i => workspace_invitation_status_of(i) === 'pending'), [state.invitations])

  const declined = useMemo(() =>
    state.invitations.filter(i => {
      const s = workspace_invitation_status_of(i)
      return s === 'declined' || s === 'revoked' || s === 'expired'
    }), [state.invitations])

  const open_detail = (member: workspace_membership): void => {
    set_detail_member(member)
    detail_state.open()
  }

  const invitation_action = async (invitation_id: string, action: 'resend' | 'revoke'): Promise<void> => {
    set_busy_id(invitation_id)
    try {
      const res = await csrf_fetch(
        action === 'resend'
          ? `/api/v3/workspaces/invitations/${invitation_id}/resend`
          : `/api/v3/workspaces/invitations/${invitation_id}`,
        { method: action === 'resend' ? 'POST' : 'DELETE' },
      )
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) { toast.danger(json?.error ?? 'Request failed'); return }
      toast.success(action === 'resend'
        ? (json?.data?.email_sent ? 'Invitation resent.' : 'Token rotated, but email delivery failed.')
        : 'Invitation revoked.')
      await load()
    } finally {
      set_busy_id(null)
    }
  }

  // - non-owner + loading + error guards mirror the previous page. - \\
  if (workspace_loading || is_loading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-2.5">
          <UsersGroupRounded size={18} color="currentColor" weight="Bold" className="text-foreground/50" />
          <span className="text-base font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>Collaboration</span>
        </div>
        <Skeleton className="h-9 w-full rounded-2xl" />
        <Skeleton className="h-48 w-full rounded-3xl" />
      </div>
    )
  }

  if (!active) {
    return (
      <Card>
        <Card.Header>
          <Card.Title>Collaboration</Card.Title>
          <Card.Description>{load_error ?? 'Workspace context could not be loaded.'}</Card.Description>
        </Card.Header>
        <Card.Content>
          <Button size="sm" variant="secondary" onPress={() => window.location.reload()}>Retry</Button>
        </Card.Content>
      </Card>
    )
  }

  if (!active.is_owner) {
    const own_workspace = workspaces.find(w => w.is_owner)
    return (
      <Card>
        <Card.Header>
          <Card.Title>Collaboration</Card.Title>
          <Card.Description>
            You are viewing {active.owner_name}&apos;s shared workspace. Switch to your workspace to manage members.
          </Card.Description>
        </Card.Header>
        {own_workspace && (
          <Card.Content>
            <LoadingButton size="sm" variant="secondary" is_pending={is_switching} onPress={() => void switch_to(own_workspace.owner_id)}>
              Switch to your workspace
            </LoadingButton>
          </Card.Content>
        )}
      </Card>
    )
  }

  const seat_label = state.seats?.limit == null
    ? `${state.seats?.used ?? 0} seats · Unlimited`
    : `${state.seats?.used ?? 0} of ${state.seats.limit} seats`
  const seat_full = state.seats?.limit != null && (state.seats?.used ?? 0) >= state.seats.limit

  const tabs: { id: collab_tab; label: string; count: number }[] = [
    { id: 'joined',   label: 'Joined',   count: state.members.length },
    { id: 'waiting',  label: 'Waiting',  count: waiting.length },
    { id: 'declined', label: 'Declined', count: declined.length },
  ]

  return (
    <div className="space-y-6">

      {/* header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <UsersGroupRounded size={18} color="currentColor" weight="Bold" className="text-foreground/50" />
          <span className="text-base font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>Collaboration</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Chip color={seat_full ? 'warning' : 'success'} variant="soft" size="sm" className="hidden sm:flex">{seat_label}</Chip>
          <Button variant="primary" size="sm" onPress={add_state.open}>
            <svg width="7" height="7" viewBox="0 0 7 7" fill="none" aria-hidden="true">
              <path d="M3.5 1v5M1 3.5h5" stroke="currentColor" strokeWidth="0.9" strokeLinecap="round" />
            </svg>
            Add team
          </Button>
        </div>
      </div>

      <Card>
        {/* tab bar */}
        <div className="relative">
          <div className="absolute bottom-0 inset-x-0 h-px bg-separator pointer-events-none" />
          <div className="flex overflow-x-auto overflow-y-hidden scrollbar-hide px-4 gap-0.5">
            {tabs.map(t => (
              <button
                key     ={t.id}
                onClick ={() => set_tab(t.id)}
                className={cn(
                  'relative text-[13px] px-4 py-3 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0',
                  'after:absolute after:bottom-0 after:inset-x-0 after:h-[1.5px] after:transition-colors',
                  tab === t.id
                    ? 'text-foreground/80 after:bg-foreground/60'
                    : 'text-foreground/35 after:bg-transparent hover:text-foreground/55',
                )}
              >
                {t.label}
                {t.count > 0 && <span className="text-[10px] rounded-full px-1.5 py-px bg-foreground/[0.07] text-foreground/50">{t.count}</span>}
              </button>
            ))}
          </div>
        </div>

        <Card.Content className="p-3 space-y-2">

          {/* JOINED */}
          {tab === 'joined' && (
            state.members.length === 0 ? (
              <p className="py-12 text-center text-[13px] text-foreground/25">No collaborators yet. Invite one with “Add team”.</p>
            ) : state.members.map(member => (
              <button
                key     ={member.id}
                onClick ={() => open_detail(member)}
                className="w-full flex items-center gap-3 rounded-2xl bg-foreground/[0.025] hover:bg-foreground/[0.05] px-4 py-3 text-left transition-colors"
              >
                <img src={member.avatar_url} alt="" className="size-9 rounded-xl object-cover shrink-0 bg-foreground/[0.06]" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] text-foreground/85 truncate">{member.display_name ?? member.member_name}</p>
                  <p className="text-[11px] text-foreground/35 truncate">
                    {member.member_email ?? 'No email'} · {member.scope_type === 'account' ? 'Entire workspace' : `${member.project_ids.length} projects`} · {member.permissions.length} permissions
                  </p>
                </div>
                <MemberStatusBadge status="active" />
              </button>
            ))
          )}

          {/* WAITING */}
          {tab === 'waiting' && (
            waiting.length === 0 ? (
              <p className="py-12 text-center text-[13px] text-foreground/25">No pending invitations.</p>
            ) : waiting.map(invitation => (
              <div key={invitation.id} className="flex items-center gap-3 rounded-2xl bg-foreground/[0.025] px-4 py-3">
                <span className="grid place-items-center size-9 rounded-xl bg-foreground/[0.06] shrink-0 text-foreground/35">
                  <Letter size={16} color="currentColor" weight="Bold" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] text-foreground/85 truncate">{invitation.email}</p>
                  <p className="text-[11px] text-foreground/35">
                    Expires {new Date(invitation.expires_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                  </p>
                </div>
                <MemberStatusBadge status="pending" />
                <Button isIconOnly size="sm" variant="ghost" isDisabled={busy_id === invitation.id} onPress={() => void invitation_action(invitation.id, 'resend')} aria-label={`Resend to ${invitation.email}`}>
                  <Restart size={14} color="currentColor" weight="Bold" />
                </Button>
                <Button isIconOnly size="sm" variant="danger-soft" isDisabled={busy_id === invitation.id} onPress={() => void invitation_action(invitation.id, 'revoke')} aria-label={`Revoke ${invitation.email}`}>
                  <TrashBinMinimalistic size={14} color="currentColor" weight="Bold" />
                </Button>
              </div>
            ))
          )}

          {/* DECLINED / inactive invitations */}
          {tab === 'declined' && (
            declined.length === 0 ? (
              <p className="py-12 text-center text-[13px] text-foreground/25">Nothing here — declined, revoked and expired invitations show up in this tab.</p>
            ) : declined.map(invitation => {
              const status = workspace_invitation_status_of(invitation) as collab_status
              const can_resend = status === 'expired'
              return (
                <div key={invitation.id} className="flex items-center gap-3 rounded-2xl bg-foreground/[0.025] px-4 py-3">
                  <span className="grid place-items-center size-9 rounded-xl bg-foreground/[0.06] shrink-0 text-foreground/35">
                    <Letter size={16} color="currentColor" weight="Bold" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] text-foreground/70 truncate">{invitation.email}</p>
                    <p className="text-[11px] text-foreground/30">
                      {new Date(invitation.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                    </p>
                  </div>
                  <MemberStatusBadge status={status} />
                  {can_resend && (
                    <Button isIconOnly size="sm" variant="ghost" isDisabled={busy_id === invitation.id} onPress={() => void invitation_action(invitation.id, 'resend')} aria-label={`Resend to ${invitation.email}`}>
                      <Restart size={14} color="currentColor" weight="Bold" />
                    </Button>
                  )}
                </div>
              )
            })
          )}

        </Card.Content>
      </Card>

      <AddTeamModal state={add_state} on_added={load} />
      <TeamDetailModal state={detail_state} member={detail_member} projects={state.projects} on_changed={load} />

    </div>
  )

}
