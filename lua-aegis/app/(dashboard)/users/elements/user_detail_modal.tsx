'use client'

// - user detail modal — profile card with overview/activity/sessions/manage tabs - \\
import { useState, useEffect,
         useRef }                from 'react'
import { Modal as HuiModal,
         useOverlayState }       from '@hui-component/modal'
import { Button }                from '@hui-component/button'
import { toast }                 from '@hui-component/toast'
import { Chip }                  from '@hui-component/chip'
import { Skeleton }              from '@hui-component/skeleton'
import { Table }                 from '@hui-component/table'
import { Avatar }                from '@hui-component/avatar'
import { Tooltip }               from '@hui-component/tooltip'
import { Calendar as HuiCalendar,
         DatePicker,
         DateField,
         Switch,
         ToggleButton }          from '@heroui/react'
import { CalendarDate,
         parseDate,
         getLocalTimeZone,
         today }                 from '@internationalized/date'
import { UserRounded,
         Copy,
         PenNewSquare,
         SettingsMinimalistic,
         Key,
         ClockCircle,
         Gamepad,
         RefreshCircle,
         Calendar,
         CrownLine,
         ShieldWarning,
         MapPoint,
         Power,
         ChatRound }             from '@solar-icons/react'
import { Xmark }                 from '@gravity-ui/icons'
import { cn,
         csrf_fetch }            from '@/lib/utils'
import { DiscordAvatarImage }    from '@/components/discord_avatar'
import { UserStatusBadge }       from './user_status_badge'
import { SessionShutdownModal }  from './session_shutdown_modal'
import { SessionMessageModal }   from './session_message_modal'
import { useWorkspace }          from '@/components/layout/workspace_provider'

// !!! TYPES !!! \\

export type user_status = 'whitelisted' | 'hwid_reset' | 'banned' | 'frozen'

export interface discord_profile {
  id          : string
  username    : string
  display_name: string
  avatar_url  : string
  banner_url  : string | null
  accent_color: number | null
  banner_color: string | null
  badges      : string[]
}

export interface roblox_profile {
  id          : string
  username    : string
  display_name: string
  avatar_url  : string
}

export interface session_view {
  session_id : string
  script_key : string | null
  key_label  : string | null
  place_id   : string | null
  place_name : string | null
  script_id  : string | null
  script_name: string | null
  executions : number
  expires_at : number
  created_at : string
  executor   : string | null
  roblox_uid : string | null
  device     : string | null
  region     : string | null
  kick_at    : number | null
}

interface user_session_inst {
  uuid     : string
  place    : string
  executor : string
  exec_time: number
}

interface user_account_inst {
  uuid       : string
  rbxusername: string
  rbxlastused: number
  rbxuserid  : number
}

export interface user_view {
  id                   : string
  project_uuid         : string
  display_name         : string
  discord_id           : string
  avatar               : string | null
  // - true when row came from the ad-reward visitor flow rather than Discord OAuth / bot redeem. - \\
  // - drives the "Ad Reward" label in the Member column when discord_id is missing.              - \\
  via_reward           : boolean
  script_key           : string
  status               : user_status
  note                 : string
  executions           : number
  total_hwid_resets    : number
  days_left            : number | null
  key_expire           : number | null
  // - paused seconds left when status='frozen' (snapshot at freeze); null when not frozen. - \\
  frozen_remaining_s   : number | null
  whitelisted_at       : number | null
  ban_reason           : string
  is_online            : boolean
  active_instances     : number
  last_seen_at         : number | null
  last_executor        : string | null
  last_place_id        : string | null
  last_place_name      : string | null
  total_roblox_accounts: number
  instances            : user_session_inst[]
  accounts             : user_account_inst[]
}

// !!! ANIMATED TAB CONTENT !!! \\

/**
 * @description wraps tab content with an animated height transition driven by ResizeObserver;
 *              only allows height to shrink on tab switches — internal collapsibles never
 *              cause the modal to reposition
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

  }, [])

  // - prevent HeroUI Switch's hidden <input> from triggering browser scroll-to-focus - \\
  const __handle_focus_capture = () => {

    const el = inner_ref.current
    if (!el) return
    const top = el.scrollTop
    requestAnimationFrame(() => { el.scrollTop = top })

  }

  return (
    <div
      className="overflow-hidden min-h-0"
      style={{
        height    : height !== null ? `${height}px` : 'auto',
        transition: 'height 280ms cubic-bezier(0.4, 0, 0.2, 1)',
      }}
    >
      <div
        ref            ={inner_ref}
        className      ="overflow-y-auto"
        onFocusCapture ={__handle_focus_capture}
        style          ={{ maxHeight: `min(${400 - max_height_offset}px, calc(100dvh - ${280 + max_height_offset}px))` }}
      >
        {children}
      </div>
    </div>
  )

}

// !!! USER DETAIL MODAL !!! \\

export interface UserDetailModalProps {
  state    : ReturnType<typeof useOverlayState>
  user     : user_view | null
  set_user : React.Dispatch<React.SetStateAction<user_view | null>>
  set_users: React.Dispatch<React.SetStateAction<user_view[]>>
}

/**
 * @description user detail modal — profile, overview/activity/sessions/manage tabs;
 *              fetches Discord profile, active sessions, and Roblox profiles when modal opens.
 *              shutdown + message confirms live in dedicated child modals (SessionShutdownModal,
 *              SessionMessageModal) that own their form state and API calls.
 * @param {UserDetailModalProps} props
 * @returns {JSX.Element}
 */
export function UserDetailModal({ state, user, set_user, set_users }: UserDetailModalProps) {

  const { can } = useWorkspace()
  const can_manage_users = can('users_manage')

  // - discord profile fetch (avatar + banner) - \\
  const [view_dc_profile, set_view_dc_profile] = useState<discord_profile | null>(null)
  const [view_dc_loading, set_view_dc_loading] = useState(false)
  const [view_tab,        set_view_tab]        = useState<'overview' | 'activity' | 'sessions' | 'manage'>('overview')

  // - active sessions: fetched per-user when modal opens - \\
  const [view_sessions,         set_view_sessions]         = useState<session_view[]>([])
  const [view_sessions_loading, set_view_sessions_loading] = useState(false)
  const [view_sessions_acting,  set_view_sessions_acting]  = useState<Record<string, 'shutdown' | 'message' | null>>({})

  // - fresh user row from /users/{id}, loaded beside /sessions. it supplies `roblox_uids` for the   - \\
  // - Roblox Accounts field instead of relying on a stale page-list cache. only dashboard fields   - \\
  // - belong in this local shape.                                                                     - \\
  const [view_user_data, set_view_user_data] = useState<{ roblox_uids?: string[] } | null>(null)

  // - which session a child modal is targeting; cleared when neither modal is open - \\
  const [target_session_id, set_target_session_id] = useState<string | null>(null)
  const shutdown_state = useOverlayState()
  const msg_state      = useOverlayState()

  // - Roblox profile cache, keyed by uid; populated lazily when sessions load - \\
  const [view_rbx_profiles,     set_view_rbx_profiles]     = useState<Record<string, roblox_profile>>({})

  // - inline "Manage" tab state — backs note/ban/expire/reset-hwid - \\
  const [edit_note,           set_edit_note]           = useState('')
  const [edit_banned,         set_edit_banned]         = useState(false)
  const [edit_ban_reason,     set_edit_ban_reason]     = useState('')
  const [edit_ban_until,      set_edit_ban_until]      = useState<CalendarDate | null>(null)
  const [edit_ban_perm,       set_edit_ban_perm]       = useState(false)
  const [edit_expire_date,    set_edit_expire_date]    = useState<CalendarDate | null>(null)
  const [edit_expire_perm,    set_edit_expire_perm]    = useState(false)
  const [edit_loading,        set_edit_loading]        = useState(false)
  const [edit_reset_loading,  set_edit_reset_loading]  = useState(false)

  // - reset internal state + fetch Discord profile + active sessions when modal opens - \\
  useEffect(() => {

    if (!state.isOpen || !user) return

    set_view_dc_profile(null)
    set_view_sessions([])
    set_view_user_data(null)
    set_view_rbx_profiles({})
    set_target_session_id(null)
    set_view_tab('overview')

    // - prime the Manage tab form so it reflects the current user without an extra fetch - \\
    set_edit_note(user.note ?? '')
    set_edit_banned(user.status === 'banned')
    set_edit_ban_reason(user.ban_reason ?? '')
    set_edit_ban_perm(true)
    set_edit_ban_until(today(getLocalTimeZone()).add({ days: 7 }))
    set_edit_expire_perm(user.key_expire == null)
    set_edit_expire_date(
      user.key_expire != null
        ? parseDate(new Date(user.key_expire * 1000).toISOString().slice(0, 10))
        : today(getLocalTimeZone()).add({ days: 30 }),
    )

    set_view_dc_loading(true)
    set_view_sessions_loading(true)

    const __dc_promise = user.discord_id
      ? fetch(`/api/v3/discord/user/${user.discord_id}`)
          .then(async res => {
            const json = await res.json() as { success: boolean; data?: { user: discord_profile } }
            if (res.ok && json.success && json.data?.user) set_view_dc_profile(json.data.user)
          })
          .catch(() => {})
      : Promise.resolve()

    // - fetch the uncached user row in parallel for the Activity tab Roblox Accounts field. - \\
    void csrf_fetch(`/api/v3/projects/${user.project_uuid}/users/${user.id}`)
      .then(async res => {
        if (!res.ok) return
        const json = await res.json() as { success: boolean; data?: { user_data?: { roblox_uids?: string[] | null } } }
        if (json.success && json.data?.user_data) {
          set_view_user_data({ roblox_uids: json.data.user_data.roblox_uids ?? [] })
        }
      })
      .catch(() => { /* silent — rendering falls back to user.total_roblox_accounts */ })

    const __sess_promise = csrf_fetch(`/api/v3/projects/${user.project_uuid}/users/${user.id}/sessions`)
      .then(async res => {
        if (!res.ok) return
        const json = await res.json() as { success: boolean; data?: { sessions: session_view[] } }
        const __sessions = json.data?.sessions ?? []
        if (json.success) set_view_sessions(__sessions)

        // - prefetch Roblox profile for every distinct uid present on the sessions - \\
        const __uids = Array.from(new Set(
          __sessions.map(s => s.roblox_uid).filter((x): x is string => typeof x === 'string' && x.length > 0),
        ))
        await Promise.all(__uids.map(async uid => {
          try {
            const r    = await fetch(`/api/v3/roblox/user/${uid}`)
            const data = await r.json() as { success: boolean; data?: { user: roblox_profile } }
            if (r.ok && data.success && data.data?.user) {
              set_view_rbx_profiles(prev => ({ ...prev, [uid]: data.data!.user }))
            }
          } catch { /* silent — table falls back to "Roblox #uid" */ }
        }))
      })
      .catch(() => {})

    void __dc_promise.finally(() => set_view_dc_loading(false))
    void __sess_promise.finally(() => set_view_sessions_loading(false))

  }, [state.isOpen, user?.id])

  // - save manage-tab edits (note + ban/unban + key_expire) for the active user - \\
  const handle_save_edit = async () => {

    if (!user) return
    set_edit_loading(true)
    try {
      // - resolve next absolute key_expire: null when permanent, else the picked date at 00:00 local - \\
      const __next_key_expire = edit_expire_perm
        ? null
        : edit_expire_date
          ? Math.floor(edit_expire_date.toDate(getLocalTimeZone()).getTime() / 1000)
          : user.key_expire
      // - resolve ban_until: null when permanent or not banned, else the picked date - \\
      const __next_ban_until = (!edit_banned || edit_ban_perm)
        ? null
        : edit_ban_until
          ? Math.floor(edit_ban_until.toDate(getLocalTimeZone()).getTime() / 1000)
          : null
      const res  = await csrf_fetch(`/api/v3/projects/${user.project_uuid}/users/${user.id}`, {
        method : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({
          note      : edit_note,
          banned    : edit_banned,
          ban_reason: edit_banned ? (edit_ban_reason || null) : null,
          ban_until : __next_ban_until,
          key_expire: __next_key_expire,
        }),
      })
      const json = await res.json()
      if (!json.success) { toast.danger(json.error ?? 'Failed to update user'); return }
      toast.success('User updated')

      const __now_s     = Math.floor(Date.now() / 1000)
      const __days_left = __next_key_expire == null
        ? null
        : Math.max(0, Math.floor((__next_key_expire - __now_s) / 86400))

      set_users(prev => prev.map(u => u.id === user.id ? {
        ...u,
        note      : edit_note,
        status    : edit_banned ? 'banned' : (u.status === 'banned' ? 'whitelisted' : u.status),
        ban_reason: edit_banned ? edit_ban_reason : '',
        key_expire: __next_key_expire,
        days_left : __days_left,
      } : u))
      // - reflect the same change on the open user so the Overview tab updates without a refetch - \\
      set_user(prev => prev ? {
        ...prev,
        note      : edit_note,
        status    : edit_banned ? 'banned' : (prev.status === 'banned' ? 'whitelisted' : prev.status),
        ban_reason: edit_banned ? edit_ban_reason : '',
        key_expire: __next_key_expire,
        days_left : __days_left,
      } : prev)
    } catch {
      toast.danger('Network error')
    } finally {
      set_edit_loading(false)
    }

  }

  // - reset HWID from the Manage tab inside the user-detail modal - \\
  const handle_user_reset_hwid = async () => {

    if (!user) return
    set_edit_reset_loading(true)
    try {
      const res  = await csrf_fetch(`/api/v3/projects/${user.project_uuid}/users/${user.id}/reset-hwid`, {
        method: 'POST',
      })
      const json = await res.json()
      if (!json.success) { toast.danger(json.error ?? 'Failed to reset HWID'); return }
      if (json.data?.no_hwid_yet) {
        toast.success('User has not bound HWID yet')
      } else {
        toast.success('HWID reset')
      }
    } catch {
      toast.danger('Network error')
    } finally {
      set_edit_reset_loading(false)
    }

  }

  return (
    <>
      {/* - confirm + compose modals — own their form state, handlers, and API calls. - */}
      {/* - parent passes the overlay state, which session is being targeted, and shared setters. - */}
      {user && can_manage_users && (
        <>
          <SessionShutdownModal
            state       ={shutdown_state}
            session_id  ={target_session_id}
            project_uuid={user.project_uuid}
            user_id     ={user.id}
            set_acting  ={set_view_sessions_acting}
            set_sessions={set_view_sessions}
          />
          <SessionMessageModal
            state       ={msg_state}
            session_id  ={target_session_id}
            project_uuid={user.project_uuid}
            user_id     ={user.id}
            set_acting  ={set_view_sessions_acting}
          />
        </>
      )}

      {/* - view user detail modal: custom portal modal — profile card layout - */}
      <HuiModal state={state}>
        <HuiModal.Backdrop isDismissable>
          <HuiModal.Container placement="center">
            <HuiModal.Dialog className="!p-0 overflow-hidden liquid-glass-border sm:!max-w-[520px] max-h-[calc(100dvh-2rem)] sm:max-h-[640px] flex flex-col">
        {user && (
          <div className="flex flex-col relative flex-1 min-h-0">

            {/* - close button: absolute top-right of modal — frosted glass - */}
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

            {/* - banner: padded on left/right/top, rounded, clipped. accent-soft fallback when no    - */}
            {/* - Discord banner / accent color is available — keeps the surface 100% on HeroUI tokens. - */}
            <div className="p-2 pb-0">
              <div
                className={cn(
                  'relative h-27 w-full shrink-0 rounded-2xl overflow-hidden',
                  !view_dc_profile?.banner_url && view_dc_profile?.accent_color == null && 'bg-accent-soft',
                )}
                style={
                  view_dc_profile?.banner_url
                    ? { background: `url("${view_dc_profile.banner_url}") center/cover` }
                    : view_dc_profile?.accent_color != null
                      ? { background: `#${view_dc_profile.accent_color.toString(16).padStart(6, '0')}` }
                      : undefined
                }
              >
                {view_dc_loading && !view_dc_profile && (
                  <Skeleton className="absolute inset-0 w-full h-full" />
                )}
              </div>
            </div>

            {/* - identity row: avatar floated up from banner. Avatar.Fallback shows Skeleton  - */}
            {/* - whenever the image isn't 'loaded' (no src yet, in flight, or failed) — never  - */}
            {/* - falls back to a letter preview.                                                  - */}
            <div className="relative z-10 px-5 -mt-10">
              <Avatar size="lg" className="size-19 rounded-full ring-4 ring-overlay bg-overlay shadow-lg shrink-0">
                <DiscordAvatarImage
                  src       ={view_dc_profile?.avatar_url ?? user.avatar ?? undefined}
                  discord_id={user.discord_id}
                  alt       ={user.display_name}
                  className ="rounded-full"
                />
                <Avatar.Fallback className="rounded-full bg-transparent p-0">
                  <Skeleton className="size-full rounded-full" />
                </Avatar.Fallback>
              </Avatar>
            </div>

            {/* - name + meta + badges. while the Discord proxy is in flight (and we have no    - */}
            {/* - cached profile yet), render a full skeleton block so the modal feels coherent  - */}
            {/* - top-to-bottom instead of mixing real text with placeholder chips.               - */}
            <div className="px-5 mt-3">
              {(view_dc_loading && !view_dc_profile) ? (
                <>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Skeleton className="h-5 w-40 rounded-md" />
                    <Skeleton className="h-5 w-20 rounded-full" />
                  </div>
                  <div className="mt-1.5 flex items-center gap-2.5 flex-wrap">
                    <Skeleton className="h-3 w-24 rounded-md" />
                    <Skeleton className="h-3 w-32 rounded-md" />
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    <Skeleton className="h-4 w-16 rounded-full" />
                    <Skeleton className="h-4 w-20 rounded-full" />
                    <Skeleton className="h-4 w-14 rounded-full" />
                  </div>
                </>
              ) : (
                <>
                  {/* display name + status chip */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-[17px] font-normal text-foreground/100 truncate leading-tight" style={{ letterSpacing: '-0.2px' }}>
                      {view_dc_profile?.display_name ?? user.display_name}
                    </p>
                    <UserStatusBadge status={user.status} />
                  </div>

                  {/* @handle · discord_id (copy) */}
                  <div className="flex items-center gap-2.5 mt-0.5 flex-wrap">
                    {view_dc_profile?.username && (
                      <span className="text-[14px] text-foreground/60">@{view_dc_profile.username}</span>
                    )}
                    {view_dc_profile?.username && user.discord_id && (
                      <span className="text-foreground/15 text-[10px] select-none">·</span>
                    )}
                    {user.discord_id && (
                      <button
                        type     ="button"
                        onClick  ={() => { navigator.clipboard.writeText(user.discord_id); toast.success('Discord ID copied') }}
                        className="text-[14px] text-foreground/35 font-mono hover:text-foreground/55 transition-colors flex items-center gap-1"
                      >
                        <Copy size={11} color="currentColor" />
                        {user.discord_id}
                      </button>
                    )}
                  </div>

                  {/* discord badges — hidden when none */}
                  {(() => {
                    const __filtered = view_dc_profile?.badges?.filter(b => !b.startsWith('HypeSquad')) ?? []
                    if (__filtered.length === 0) return null
                    return (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {__filtered.map(b => (
                          <Chip key={b} size="sm" variant="soft" color="accent" className="text-[10px]">{b}</Chip>
                        ))}
                      </div>
                    )
                  })()}
                </>
              )}
            </div>

            {/* - tab bar: outer positions the separator line; inner scrolls only horizontally - */}
            <div className="relative mt-4">
              <div className="absolute bottom-0 inset-x-0 h-px bg-separator pointer-events-none" />
              <div className="flex overflow-x-auto overflow-y-hidden scrollbar-hide px-4 gap-0.5">
                {([
                  { id: 'overview' as const, label: 'Overview' },
                  { id: 'activity' as const, label: 'Activity' },
                  { id: 'sessions' as const, label: 'Active Sessions' },
                  ...(can_manage_users ? [{ id: 'manage' as const, label: 'Manage' }] : []),
                ]).map(({ id, label }) => (
                  <button
                    key      ={id}
                    onClick  ={() => set_view_tab(id)}
                    className={cn(
                      'relative text-[13px] px-4 py-2.5 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0',
                      'after:absolute after:bottom-0 after:inset-x-0 after:h-[1.5px] after:transition-colors',
                      view_tab === id
                        ? 'text-foreground/80 after:bg-foreground/60'
                        : 'text-foreground/35 after:bg-transparent hover:text-foreground/55',
                    )}
                  >
                    {label}
                    {id === 'sessions' && view_sessions.length > 0 && (
                      <span className="text-[10px] rounded-full px-1.5 py-px bg-success-soft-hover text-success">
                        {view_sessions.length}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>

            {/* - tab content - */}
            <AnimatedTabContent tab_key={view_tab} max_height_offset={view_tab === 'manage' ? 72 : 0}>

              {/* overview: script key, days left, note, ban reason */}
              {view_tab === 'overview' && (
                <div className="divide-y divide-separator pb-2">

                  <div className="flex items-center gap-4 px-5 py-2.5">
                    <div className="flex items-center gap-2.5 w-36 shrink-0">
                      <Key size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                      <span className="text-[13px] text-foreground/40">Script Key</span>
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[13px] text-foreground/75 truncate font-mono">{user.script_key}</span>
                      <Button
                        isIconOnly
                        size     ="sm"
                        variant  ="ghost"
                        aria-label="Copy key"
                        onPress  ={() => { navigator.clipboard.writeText(user.script_key); toast.success('Key copied') }}
                        className="shrink-0"
                      >
                        <Copy size={11} color="currentColor" />
                      </Button>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 px-5 py-2.5">
                    <div className="flex items-center gap-2.5 w-36 shrink-0">
                      <Calendar size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                      <span className="text-[13px] text-foreground/40">Days Left</span>
                    </div>
                    {(() => {
                      const __is_expired = user.key_expire != null && user.key_expire * 1000 < Date.now()
                      if (user.days_left === null) return <span className="text-[13px] text-foreground/75">Permanent</span>
                      if (__is_expired)            return <span className="text-[13px] text-danger">This key has expired</span>
                      return <span className="text-[13px] text-foreground/75">{user.days_left} days</span>
                    })()}
                  </div>

                  <div className="flex items-center gap-4 px-5 py-2.5">
                    <div className="flex items-center gap-2.5 w-36 shrink-0">
                      <ClockCircle size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                      <span className="text-[13px] text-foreground/40">Whitelisted At</span>
                    </div>
                    <span className="text-[13px] text-foreground/75">
                      {user.whitelisted_at
                        ? new Date(user.whitelisted_at * 1000).toLocaleString()
                        : '—'
                      }
                    </span>
                  </div>

                  {user.note && (
                    <div className="flex items-start gap-4 px-5 py-2.5">
                      <div className="flex items-center gap-2.5 w-36 shrink-0">
                        <PenNewSquare size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                        <span className="text-[13px] text-foreground/40">Note</span>
                      </div>
                      <span className="text-[13px] text-foreground/75 whitespace-pre-wrap wrap-break-word">{user.note}</span>
                    </div>
                  )}

                  {user.status === 'banned' && user.ban_reason && (
                    <div className="flex items-start gap-4 px-5 py-2.5">
                      <div className="flex items-center gap-2.5 w-36 shrink-0">
                        <ShieldWarning size={13} color="currentColor" weight="Bold" className="text-danger/60" />
                        <span className="text-[13px] text-danger/60">Ban Reason</span>
                      </div>
                      <span className="text-[13px] text-danger/80 whitespace-pre-wrap wrap-break-word">{user.ban_reason}</span>
                    </div>
                  )}

                </div>
              )}

              {/* activity: executions, resets, last seen, last executor, last place id, instances */}
              {view_tab === 'activity' && (
                <div className="divide-y divide-separator pb-2">

                  <div className="flex items-center gap-4 px-5 py-2.5">
                    <div className="flex items-center gap-2.5 w-36 shrink-0">
                      <CrownLine size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                      <span className="text-[13px] text-foreground/40">Total Executions</span>
                    </div>
                    <span className="text-[13px] text-foreground/75">{user.executions.toLocaleString()}</span>
                  </div>

                  <div className="flex items-center gap-4 px-5 py-2.5">
                    <div className="flex items-center gap-2.5 w-36 shrink-0">
                      <RefreshCircle size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                      <span className="text-[13px] text-foreground/40">HWID Resets</span>
                    </div>
                    <span className="text-[13px] text-foreground/75">{user.total_hwid_resets}</span>
                  </div>

                  <div className="flex items-center gap-4 px-5 py-2.5">
                    <div className="flex items-center gap-2.5 w-36 shrink-0">
                      <ClockCircle size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                      <span className="text-[13px] text-foreground/40">Last Seen</span>
                    </div>
                    <span className="text-[13px] text-foreground/75">
                      {user.last_seen_at
                        ? new Date(user.last_seen_at * 1000).toLocaleString()
                        : 'Never'
                      }
                    </span>
                  </div>

                  <div className="flex items-center gap-4 px-5 py-2.5">
                    <div className="flex items-center gap-2.5 w-36 shrink-0">
                      <Gamepad size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                      <span className="text-[13px] text-foreground/40">Last Executor</span>
                    </div>
                    <span className="text-[13px] text-foreground/75 truncate">
                      {user.last_executor || '—'}
                    </span>
                  </div>

                  <div className="flex items-center gap-4 px-5 py-2.5">
                    <div className="flex items-center gap-2.5 w-36 shrink-0">
                      <MapPoint size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                      <span className="text-[13px] text-foreground/40">Last Place ID</span>
                    </div>
                    {user.last_place_id ? (
                      <span className="text-[13px] text-foreground/75 truncate min-w-0">
                        <span className="font-mono">{user.last_place_id}</span>
                        {user.last_place_name && (
                          <span className="text-foreground/40"> ({user.last_place_name})</span>
                        )}
                      </span>
                    ) : (
                      <span className="text-[13px] text-foreground/75">—</span>
                    )}
                  </div>

                  <div className="flex items-center gap-4 px-5 py-2.5">
                    <div className="flex items-center gap-2.5 w-36 shrink-0">
                      <SettingsMinimalistic size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                      <span className="text-[13px] text-foreground/40">Active Instances</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {/* - source: live view_sessions (fetched per-modal-open, no 60s page-cache lag). - \\ */}
                      {/* - matches the Active Sessions tab badge above — single source of truth.       - \\ */}
                      {view_sessions.length > 0 && (
                        <span className="size-2 rounded-full bg-success shrink-0" />
                      )}
                      <span className="text-[13px] text-foreground/75">{view_sessions.length}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 px-5 py-2.5">
                    <div className="flex items-center gap-2.5 w-36 shrink-0">
                      <UserRounded size={13} color="currentColor" weight="Bold" className="text-foreground/35" />
                      <span className="text-[13px] text-foreground/40">Roblox Accounts</span>
                    </div>
                    {/* - source: fresh user_get response (view_user_data.roblox_uids.length) — fallback   - \\ */}
                    {/* - use the page-list value until the fresh fetch lands. the backend writes via v9   - \\ */}
                    {/* - start (user_track_roblox_uid).                                                    - \\ */}
                    <span className="text-[13px] text-foreground/75">{view_user_data?.roblox_uids?.length ?? user.total_roblox_accounts}</span>
                  </div>

                </div>
              )}

              {/* sessions: roblox avatar + display/username + meta + shutdown/message buttons */}
              {view_tab === 'sessions' && (
                view_sessions_loading ? (
                  // - skeleton matches the live table shape: header row + 2 data rows - \\
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-separator">
                          <th className="px-3 py-3 text-left"><Skeleton className="h-3 w-14 rounded" /></th>
                          <th className="px-3 py-3 text-left"><Skeleton className="h-3 w-20 rounded" /></th>
                          <th className="px-3 py-3 text-left"><Skeleton className="h-3 w-16 rounded" /></th>
                          <th className="px-3 py-3 text-left"><Skeleton className="h-3 w-20 rounded" /></th>
                          <th className="px-3 py-3 text-left"><Skeleton className="h-3 w-12 rounded" /></th>
                          <th className="px-3 py-3" />
                        </tr>
                      </thead>
                      <tbody>
                        {[0, 1].map(i => (
                          <tr key={i} className="border-b border-separator last:border-0">
                            <td className="px-3 py-3">
                              <div className="flex items-center gap-2.5">
                                <Skeleton className="size-9 rounded-xl shrink-0" />
                                <div className="space-y-1.5">
                                  <Skeleton className="h-3 w-24 rounded" />
                                  <Skeleton className="h-2.5 w-16 rounded opacity-60" />
                                </div>
                              </div>
                            </td>
                            <td className="px-3 py-3"><Skeleton className="h-3 w-14 rounded" /></td>
                            <td className="px-3 py-3"><Skeleton className="h-3 w-16 rounded" /></td>
                            <td className="px-3 py-3"><Skeleton className="h-3 w-24 rounded" /></td>
                            <td className="px-3 py-3"><Skeleton className="h-3 w-28 rounded" /></td>
                            <td className="px-3 py-3">
                              <div className="flex items-center justify-end gap-1">
                                <Skeleton className="size-7 rounded-md" />
                                <Skeleton className="size-7 rounded-md" />
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : view_sessions.length === 0 ? (
                  <div className="px-5 py-12 text-center">
                    <p className="text-[13px] text-foreground/30">No active sessions</p>
                  </div>
                ) : (
                  <Table aria-label="Active sessions" className="rounded-none border-x-0">
                    <Table.ScrollContainer>
                      <Table.Content aria-label="Active sessions">
                        <Table.Header>
                          <Table.Column id="member"    isRowHeader className="whitespace-nowrap">Member</Table.Column>
                          <Table.Column id="started"               className="whitespace-nowrap">Active Since</Table.Column>
                          <Table.Column id="executor"              className="whitespace-nowrap">Executor</Table.Column>
                          <Table.Column id="script"                className="whitespace-nowrap">Script Used</Table.Column>
                          <Table.Column id="place"                 className="whitespace-nowrap">Place</Table.Column>
                          <Table.Column id="actions"               >{''}</Table.Column>
                        </Table.Header>
                        <Table.Body>
                          {view_sessions.map(sess => {
                            const __profile     = sess.roblox_uid ? view_rbx_profiles[sess.roblox_uid] : undefined
                            const __display     = __profile?.display_name
                                                ?? (sess.roblox_uid ? `Roblox #${sess.roblox_uid}` : 'Unknown player')
                            const __username    = __profile?.username
                                                ? `@${__profile.username}`
                                                : sess.roblox_uid ? sess.roblox_uid : '—'
                            const __avatar_url  = __profile?.avatar_url
                                                ?? (sess.roblox_uid
                                                  ? `https://www.roblox.com/headshot-thumbnail/image?userId=${sess.roblox_uid}&width=150&height=150&format=png`
                                                  : null)
                            const __started_ms  = new Date(sess.created_at).getTime()
                            const __started_ago = (() => {
                              const __ms = Date.now() - __started_ms
                              const __m  = Math.floor(__ms / 60000)
                              if (__m < 1)  return 'just now'
                              if (__m < 60) return `${__m}m ago`
                              const __h = Math.floor(__m / 60)
                              if (__h < 24) return `${__h}h ago`
                              return `${Math.floor(__h / 24)}d ago`
                            })()
                            const __started_full = new Date(__started_ms).toLocaleString()
                            const __acting       = view_sessions_acting[sess.session_id]
                            const __place_label  = sess.place_name
                                                ?? (sess.place_id ? `Place #${sess.place_id}` : '—')

                            return (
                              <Table.Row key={sess.session_id} id={sess.session_id}>

                                {/* - member: avatar + display name + @username. fallback is a Skeleton so the - */}
                                {/* - avatar slot stays in a "loading" state until Roblox's redirect resolves; - */}
                                {/* - a load failure (404 etc.) keeps the Skeleton instead of revealing a letter. - */}
                                <Table.Cell>
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <Avatar size="sm" className="size-9 rounded-xl shrink-0 bg-default/40 overflow-hidden">
                                      {__avatar_url && <Avatar.Image src={__avatar_url} alt={__display} className="rounded-xl" />}
                                      <Avatar.Fallback className="rounded-xl bg-transparent p-0">
                                        <Skeleton className="size-full rounded-xl" />
                                      </Avatar.Fallback>
                                    </Avatar>
                                    <div className="flex flex-col min-w-0">
                                      <span className="text-xs font-medium truncate">{__display}</span>
                                      <span className="text-[11px] text-foreground/40 truncate">{__username}</span>
                                    </div>
                                  </div>
                                </Table.Cell>

                                {/* - active since: relative + tooltip with absolute timestamp - */}
                                <Table.Cell>
                                  <Tooltip>
                                    <Tooltip.Trigger>
                                      <span className="text-xs text-foreground/65 whitespace-nowrap cursor-default">
                                        {__started_ago}
                                      </span>
                                    </Tooltip.Trigger>
                                    <Tooltip.Content>
                                      <p className="text-xs">{__started_full}</p>
                                    </Tooltip.Content>
                                  </Tooltip>
                                </Table.Cell>

                                {/* - executor (real, sourced from sessions.metadata) - */}
                                <Table.Cell>
                                  <span className="text-xs text-foreground/65">
                                    {sess.executor || '—'}
                                  </span>
                                </Table.Cell>

                                {/* - which project script the loader is running. name resolved server-side. - */}
                                <Table.Cell>
                                  <span className="text-xs text-foreground/65 truncate max-w-45 block">
                                    {sess.script_name ?? (sess.script_id ? `Script #${sess.script_id.slice(0, 8)}` : '—')}
                                  </span>
                                </Table.Cell>

                                {/* - place name (resolved server-side) - */}
                                <Table.Cell>
                                  <span className="text-xs text-foreground/65 truncate max-w-45 block">
                                    {__place_label}
                                  </span>
                                </Table.Cell>

                                {/* - actions: message + shutdown — solar icons in Bold (filled) weight - */}
                                <Table.Cell>
                                  {can_manage_users && <div className="flex items-center justify-end gap-1">
                                    <Button
                                      isIconOnly
                                      size      ="sm"
                                      variant   ="secondary"
                                      aria-label="Message session"
                                      isDisabled={__acting === 'message'}
                                      onPress   ={() => {
                                        set_target_session_id(sess.session_id)
                                        msg_state.open()
                                      }}
                                    >
                                      <ChatRound size={13} color="currentColor" weight="Bold" />
                                    </Button>
                                    <Button
                                      isIconOnly
                                      size      ="sm"
                                      variant   ="danger-soft"
                                      aria-label="Shutdown session"
                                      isDisabled={__acting === 'shutdown'}
                                      onPress   ={() => {
                                        set_target_session_id(sess.session_id)
                                        shutdown_state.open()
                                      }}
                                    >
                                      <Power size={13} color="currentColor" weight="Bold" />
                                    </Button>
                                  </div>}
                                </Table.Cell>

                              </Table.Row>
                            )
                          })}
                        </Table.Body>
                      </Table.Content>
                    </Table.ScrollContainer>

                  </Table>
                )
              )}

              {/* manage: iOS-style grouped settings — note + expire + blacklist + reset HWID */}
              {view_tab === 'manage' && can_manage_users && (
                <div className="flex flex-col">
                <div className="px-5 pt-4 pb-0 space-y-5">

                  {/* PROFILE — note input rendered as a single-row inset list */}
                  <section className="space-y-1.5">
                    <p className="px-1 text-[11px] text-foreground/40">Profile</p>
                    <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden">
                      <div className="px-4 py-3 flex items-center gap-3">
                        <PenNewSquare size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                        <input
                          aria-label ="User note"
                          placeholder="Add a note about this user"
                          value      ={edit_note}
                          onChange   ={e => set_edit_note(e.target.value)}
                          className  ="flex-1 bg-transparent text-[13px] text-foreground/85 placeholder:text-foreground/30 outline-none"
                        />
                      </div>
                    </div>
                  </section>

                  {/* CHANGE EXPIRE TIME — permanent toggle row + date picker row, always visible */}
                  <section className="space-y-1.5">
                    <p className="px-1 text-[11px] text-foreground/40">Change Expire Time</p>
                    <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden divide-y divide-separator">

                      {/* permanent toggle */}
                      <div className="px-4 py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <ClockCircle size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-[13px] text-foreground/85">Permanent</p>
                            <p className="text-[11px] text-foreground/40 truncate">Key never expires</p>
                          </div>
                        </div>
                        <Switch
                          id        ="sw-expire-perm"
                          isSelected={edit_expire_perm}
                          onChange  ={set_edit_expire_perm}
                          aria-label="Permanent key"
                        >
                          <Switch.Control><Switch.Thumb /></Switch.Control>
                        </Switch>
                      </div>

                      {/* date picker — locked when permanent is on */}
                      <div className={cn('px-4 py-3 flex items-center gap-3 transition-opacity duration-150', edit_expire_perm && 'opacity-30 pointer-events-none')}>
                        <Calendar size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                        <DatePicker
                          aria-label="Expire date"
                          value     ={edit_expire_date ?? today(getLocalTimeZone())}
                          onChange  ={(d) => set_edit_expire_date(d as CalendarDate)}
                          minValue  ={today(getLocalTimeZone())}
                          className ="flex-1"
                          name      ="expire_date"
                        >
                          <DateField.Group fullWidth>
                            <DateField.Input>
                              {(segment) => <DateField.Segment segment={segment} />}
                            </DateField.Input>
                            <DateField.Suffix>
                              <DatePicker.Trigger>
                                <DatePicker.TriggerIndicator />
                              </DatePicker.Trigger>
                            </DateField.Suffix>
                          </DateField.Group>
                          <DatePicker.Popover>
                            <HuiCalendar aria-label="Expire date">
                              <HuiCalendar.Header>
                                <HuiCalendar.YearPickerTrigger>
                                  <HuiCalendar.YearPickerTriggerHeading />
                                  <HuiCalendar.YearPickerTriggerIndicator />
                                </HuiCalendar.YearPickerTrigger>
                                <HuiCalendar.NavButton slot="previous" />
                                <HuiCalendar.NavButton slot="next" />
                              </HuiCalendar.Header>
                              <HuiCalendar.Grid>
                                <HuiCalendar.GridHeader>
                                  {(day) => <HuiCalendar.HeaderCell>{day}</HuiCalendar.HeaderCell>}
                                </HuiCalendar.GridHeader>
                                <HuiCalendar.GridBody>
                                  {(date) => <HuiCalendar.Cell date={date} />}
                                </HuiCalendar.GridBody>
                              </HuiCalendar.Grid>
                              <HuiCalendar.YearPickerGrid>
                                <HuiCalendar.YearPickerGridBody>
                                  {({ year }) => <HuiCalendar.YearPickerCell year={year} />}
                                </HuiCalendar.YearPickerGridBody>
                              </HuiCalendar.YearPickerGrid>
                            </HuiCalendar>
                          </DatePicker.Popover>
                        </DatePicker>
                      </div>

                    </div>
                  </section>

                  {/* MODERATION — blacklist + hwid, dua card terpisah dalam satu section */}
                  <section className="space-y-1.5">
                    <p className="px-1 text-[11px] text-foreground/40">Moderation</p>

                    <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden divide-y divide-separator">

                      <div className="px-4 py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <ShieldWarning size={15} color="currentColor" weight="Bold" className={cn('shrink-0', edit_banned ? 'text-danger/80' : 'text-foreground/45')} />
                          <div className="min-w-0">
                            <p className="text-[13px] text-foreground/85">Blacklist user</p>
                            <p className="text-[11px] text-foreground/40 truncate">Block script resolution</p>
                          </div>
                        </div>
                        <Switch
                          id        ="sw-blacklist"
                          isSelected={edit_banned}
                          onChange  ={set_edit_banned}
                          aria-label="Blacklist user"
                        >
                          <Switch.Control><Switch.Thumb /></Switch.Control>
                        </Switch>
                      </div>

                      {edit_banned && (
                        <>
                          {/* - ban reason - */}
                          <div className="px-4 py-3 flex items-center gap-3">
                            <PenNewSquare size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                            <input
                              aria-label ="Ban reason"
                              placeholder="Reason (optional)"
                              value      ={edit_ban_reason}
                              onChange   ={e => set_edit_ban_reason(e.target.value)}
                              className  ="flex-1 bg-transparent text-[13px] text-foreground/85 placeholder:text-foreground/30 outline-none"
                            />
                          </div>

                          {/* - expire date — header + date picker wrapped as one child (no divider between them) - */}
                          <div className="flex flex-col">

                            <div className="px-4 pt-3 pb-1 flex items-center gap-3">
                              <Calendar size={15} color="currentColor" weight="Bold" className="shrink-0 text-foreground/45" />
                              <div className="min-w-0">
                                <p className="text-[13px] text-foreground/85">Expire date</p>
                                <p className="text-[11px] text-foreground/40">Set ban duration</p>
                              </div>
                            </div>

                            <div className="px-4 pt-1 pb-4 flex items-center gap-2 ml-6.75">
                              <div className={cn('flex-1 transition-opacity duration-150', edit_ban_perm && 'opacity-30 pointer-events-none')}>
                                <DatePicker
                                  aria-label="Ban expire date"
                                  value     ={edit_ban_until ?? today(getLocalTimeZone())}
                                  onChange  ={(d) => set_edit_ban_until(d as CalendarDate)}
                                  minValue  ={today(getLocalTimeZone())}
                                  className ="w-full"
                                  name      ="ban_until"
                                >
                                  <DateField.Group fullWidth>
                                    <DateField.Input>
                                      {(segment) => <DateField.Segment segment={segment} />}
                                    </DateField.Input>
                                    <DateField.Suffix>
                                      <DatePicker.Trigger>
                                        <DatePicker.TriggerIndicator />
                                      </DatePicker.Trigger>
                                    </DateField.Suffix>
                                  </DateField.Group>
                                  <DatePicker.Popover style={{ minWidth: '288px' }}>
                                    <HuiCalendar aria-label="Ban expire date">
                                      <HuiCalendar.Header>
                                        <HuiCalendar.YearPickerTrigger>
                                          <HuiCalendar.YearPickerTriggerHeading />
                                          <HuiCalendar.YearPickerTriggerIndicator />
                                        </HuiCalendar.YearPickerTrigger>
                                        <HuiCalendar.NavButton slot="previous" />
                                        <HuiCalendar.NavButton slot="next" />
                                      </HuiCalendar.Header>
                                      <HuiCalendar.Grid>
                                        <HuiCalendar.GridHeader>
                                          {(day) => <HuiCalendar.HeaderCell>{day}</HuiCalendar.HeaderCell>}
                                        </HuiCalendar.GridHeader>
                                        <HuiCalendar.GridBody>
                                          {(date) => <HuiCalendar.Cell date={date} />}
                                        </HuiCalendar.GridBody>
                                      </HuiCalendar.Grid>
                                      <HuiCalendar.YearPickerGrid>
                                        <HuiCalendar.YearPickerGridBody>
                                          {({ year }) => <HuiCalendar.YearPickerCell year={year} />}
                                        </HuiCalendar.YearPickerGridBody>
                                      </HuiCalendar.YearPickerGrid>
                                    </HuiCalendar>
                                  </DatePicker.Popover>
                                </DatePicker>
                              </div>
                              <ToggleButton
                                isSelected={edit_ban_perm}
                                onChange  ={() => set_edit_ban_perm(v => !v)}
                                size      ="sm"
                                className ="shrink-0 data-[selected=true]:bg-[#0088F6] data-[selected=true]:text-white data-[selected=true]:border-[#0088F6]"
                              >
                                Permanent
                              </ToggleButton>
                            </div>

                          </div>
                        </>
                      )}

                    </div>

                  </section>

                  {/* OTHERS — standalone actions */}
                  <section className="space-y-1.5">
                    <p className="px-1 text-[11px] text-foreground/40">Others</p>
                    <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden">
                      <div className="px-4 py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <RefreshCircle size={15} color="currentColor" weight="Bold" className="text-foreground/45 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-[13px] text-foreground/85">Reset HWID</p>
                            <p className="text-[11px] text-foreground/40 truncate">Rebind on next execution</p>
                          </div>
                        </div>
                        <Button
                          variant   ="danger-soft"
                          size      ="sm"
                          isDisabled={edit_reset_loading}
                          onPress   ={handle_user_reset_hwid}
                        >
                          {edit_reset_loading ? 'Resetting...' : 'Reset'}
                        </Button>
                      </div>
                    </div>
                  </section>

                </div>
                <div className="px-5 pt-2 pb-6">
                  <Button
                    variant   ="primary"
                    isDisabled={edit_loading}
                    onPress   ={handle_save_edit}
                    className ="w-full"
                  >
                    {edit_loading ? 'Saving...' : 'Save Changes'}
                  </Button>
                </div>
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
