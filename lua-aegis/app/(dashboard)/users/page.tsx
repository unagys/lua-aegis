'use client'

// - lua-aegis users page — per-project user management table - \\
import { useState, useEffect,
         useRef, useCallback,
         memo }                   from 'react'
import { useRouter }              from 'next/navigation'
import type { Selection,
              SortDescriptor }   from 'react-aria-components'
import type { proj_users_item,
              proj_user_entry }  from '@/models'
import { UserRounded,
         TrashBinTrash,
         AltArrowUp,
         Eye,
         Copy,
         AddCircle,
         Filter,
         List,
         FolderError }           from '@solar-icons/react'
import { cn,
         csrf_fetch }           from '@/lib/utils'
import { normalise_discord_avatar } from '@/lib/discord_avatar'
import { request_discord_avatar_refresh } from '@/components/discord_avatar'
import { usePreviewSeed }           from '@/components/marketing/preview_seed'
import { useWorkspace }             from '@/components/layout/workspace_provider'

import { AppModal,
         useOverlayState }       from '@hui-component/modal'
import { Button }                from '@hui-component/button'
import { toast }                 from '@hui-component/toast'
import { Chip }                  from '@hui-component/chip'
import { Checkbox }              from '@hui-component/checkbox'
import { Skeleton }              from '@hui-component/skeleton'
import { Dropdown, Label }       from '@hui-component/dropdown'
import { Input }                 from '@hui-component/input'
import { Pagination }            from '@hui-component/pagination'
import { Table }                 from '@hui-component/table'
import { Avatar }                from '@hui-component/avatar'
import { Badge }                 from '@hui-component/badge'
import { Popover }               from '@hui-component/popover'
import { Card }                  from '@hui-component/card'
import { Select, ListBox }       from '@hui-component/select'

import { UserDetailModal }       from './elements/user_detail_modal'
import { ManageUsersModal }      from './elements/manage_users_modal'
import { AddUserModal }          from './elements/add_user_modal'
import { BulkActionBar,
         BulkActionModal }       from './elements/bulk_actions'
import type { bulk_kind,
              bulk_params }      from './elements/bulk_actions'
import type { user_status,
              user_view,
              discord_profile } from './elements/user_detail_modal'
import { UserStatusBadge }       from './elements/user_status_badge'


// !!! TYPES !!! \\

interface project_view {
  uuid: string
  name: string
  desc: string
}

const __page_size_options = [25, 50, 100, 150]
const __page_size_default = 50

// !!! API MAPPING !!! \\

// - sort column id → user_view field - \\
const __sort_key: Record<string, keyof user_view> = {
  script_key       : 'script_key',
  username         : 'display_name',
  status           : 'status',
  executions       : 'executions',
  total_hwid_resets: 'total_hwid_resets',
  days_left        : 'days_left',
}

/**
 * @description maps a raw API proj_user_entry to the UI user_view shape
 * @param {proj_user_entry} u            - raw user from API
 * @param {string}          project_uuid - parent project UUID
 * @returns {user_view}
 */
function map_user(u: proj_user_entry, project_uuid: string): user_view {
  const now_s      = Math.floor(Date.now() / 1000)
  const is_frozen  = u.status === 'frozen'
  // - frozen rows show the PAUSED remaining time (snapshot at freeze), not a live key_expire-now that - \\
  // - keeps ticking. non-frozen rows derive days-left from the absolute key_expire as before.          - \\
  const days_left = is_frozen
    ? (u.frozen_remaining_s != null ? Math.max(0, Math.floor(u.frozen_remaining_s / 86400)) : null)
    : (u.key_expire != null ? Math.max(0, Math.floor((u.key_expire - now_s) / 86400)) : null)
  // - the HWID Reset badge requires a prior reset and a still-unbound fingerprint. this excludes - \\
  // - initial unclaimed keys and clears the badge after /v9/init commits a replacement fingerprint. - \\
  const status: user_status =
    u.banned                                       ? 'banned'     :
    is_frozen                                      ? 'frozen'     :
    u.total_resets > 0 && u.status === 'no_hwid'   ? 'hwid_reset' :
                                                     'whitelisted'
  return {
    id               : u.user_uuid,
    project_uuid,
    display_name     : u.user_dc_username,
    discord_id       : u.user_discord_id,
    avatar           : u.user_dc_av,
    via_reward       : u.user_via_reward,
    script_key       : u.user_key,
    status,
    note             : u.whitelist_note,
    executions       : u.total_exec,
    total_hwid_resets: u.total_resets,
    days_left,
    key_expire       : u.key_expire          ?? null,
    frozen_remaining_s: u.frozen_remaining_s ?? null,
    whitelisted_at   : u.user_whitelisted_at ?? null,
    ban_reason       : u.ban_reason          ?? '',
    is_online        : u.instance.length > 0,
    active_instances : u.instance.length,
    last_seen_at         : u.last_seen_at  ?? null,
    last_executor        : u.last_executor ?? null,
    last_place_id        : u.last_place_id ?? null,
    last_place_name      : u.last_place_name ?? null,
    total_roblox_accounts: u.total_roblox_accounts ?? 0,
    instances        : (u.instance ?? []).map(i => ({
      uuid     : i.i_uuid,
      place    : i.place,
      executor : i.script,
      exec_time: i.exec_time,
    })),
    accounts         : (u.accounts ?? []).map(a => ({
      uuid       : a.a_uuid,
      rbxusername: a.rbxusername,
      rbxlastused: a.rbxlastused,
      rbxuserid  : a.rbxuserid,
    })),
  }
}

/**
 * @description maps a raw API proj_users_item to the UI project_view shape
 * @param {proj_users_item} p - raw project from API
 * @returns {project_view}
 */
function map_project(p: proj_users_item): project_view {
  return { uuid: p.uuid, name: p.proj_name, desc: p.proj_desc }
}

// !!! PAGE NUMBERS HELPER !!! \\

/**
 * @description builds page number list with ellipsis for large page counts
 * @param {number} current - current 1-based page
 * @param {number} total   - total page count
 * @returns {(number | 'ellipsis')[]}
 */
function get_page_list(current: number, total: number): (number | 'ellipsis')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const result: (number | 'ellipsis')[] = [1]
  if (current > 3)               result.push('ellipsis')
  for (let p = Math.max(2, current - 1); p <= Math.min(total - 1, current + 1); p++) result.push(p)
  if (current < total - 2)       result.push('ellipsis')
  result.push(total)
  return result
}

// !!! SORTABLE COLUMN HEADER !!! \\

/**
 * @description renders column label with sort arrow indicator
 * @param {{ children: React.ReactNode; sort_direction?: 'ascending' | 'descending' }} props
 * @returns {JSX.Element}
 */
function SortableColumnHeader({ children, sort_direction }: {
  children      : React.ReactNode
  sort_direction?: 'ascending' | 'descending'
}) {
  return (
    <span className="flex items-center justify-between gap-1">
      {children}
      {!!sort_direction && (
        <span className={cn(
          'inline-flex transition-transform duration-100',
          sort_direction === 'descending' ? 'rotate-180' : '',
        )}>
          <AltArrowUp size={10} color="currentColor" />
        </span>
      )}
    </span>
  )
}

// !!! USER AVATAR WITH SKELETON !!! \\

/**
 * @description avatar that strictly waits on the Discord API response before rendering.
 *   while `pending` is true (request in flight) it shows a skeleton. when an avatar URL 404s
 *   (Discord rotates the avatar hash → stored CDN URL becomes permanently broken), the
 *   onError handler force-refreshes via /api/v3/discord/user/<id>?force_refresh=true. one
 *   retry per mount — if the fresh URL also 404s, the skeleton stays up rather than flashing
 *   an initial-letter chip.
 * @param {{ display_name, avatar, pending?, discord_id? }} props
 * @returns {JSX.Element}
 */
function UserAvatar({ display_name, avatar, pending, discord_id }: {
  display_name : string
  avatar       : string | null
  pending     ?: boolean
  discord_id  ?: string | null
}) {
  const [img_loaded, set_img_loaded]         = useState(false)
  const [current_url, set_current_url]       = useState<string | null>(avatar)
  const [refresh_tried, set_refresh_tried]   = useState(false)

  // - keep local current_url in sync when the caller-supplied avatar changes (e.g. row hydrates - \\
  // - via /details streaming). reset the refresh-try flag too so a brand-new URL gets one retry. - \\
  useEffect(() => {

    set_current_url(avatar)
    set_refresh_tried(false)
    set_img_loaded(false)

  }, [avatar])

  // - "pending" = waiting on /api/v3/discord/user/details. "!img_loaded" stays true forever - \\
  // - if the image URL never fires onLoad — keeps the skeleton up instead of showing a letter. - \\
  const __show_skeleton = pending || !img_loaded

  const __on_avatar_error = async () => {

    // - one retry per mount. delegates to the shared queue (components/discord_avatar.tsx) which     - \\
    // - coalesces concurrent 404s on the page into ONE batched POST so the 50-row /users page can't - \\
    // - fan out 50 sequential single-endpoint calls against the tighter 60/5min single budget.        - \\
    if (refresh_tried || !discord_id) return
    set_refresh_tried(true)
    const __fresh = await request_discord_avatar_refresh(discord_id)
    if (__fresh && __fresh !== current_url) set_current_url(__fresh)

  }

  return (
    <div className="relative size-8 shrink-0">
      {__show_skeleton && <Skeleton className="absolute inset-0 size-8 rounded-lg" />}
      {!pending && current_url && (
        <Avatar size="sm" className={cn('rounded-lg', __show_skeleton && 'invisible')}>
          <Avatar.Image
            src    ={current_url}
            alt    ={display_name}
            onLoad ={() => set_img_loaded(true)}
            onError={__on_avatar_error}
          />
        </Avatar>
      )}
    </div>
  )
}

// !!! MARQUEE KEY !!! \\

/**
 * @description displays a script key with left-right marquee animation when text overflows
 * @param {{ value: string }} props
 * @returns {JSX.Element}
 */
// - keyframes + .marquee-key + .marquee-host:hover .marquee-key live in globals.css so the CSS - \\
// - is parsed once instead of once-per-rendered-row. `marquee-host` is a plain class (not Tailwind - \\
// - `group/key`) — Tailwind v4 doesn't preserve the `\/` escape in the emitted HTML class for      - \\
// - custom-CSS targeting, which left the animation permanently paused on hover.                     - \\
function MarqueeKey({ value }: { value: string }) {
  return (
    <div className="marquee-host w-[140px] overflow-hidden relative">
      <div className="flex items-center gap-1">
        <span className="marquee-key text-xs font-mono text-foreground/60">{value}</span>
      </div>
    </div>
  )
}

// !!! USER ROW (memoized) !!! \\

// - per-row state that's stable per id (user) + per-id discord profile slice. extracted out of  - \\
// - the page's paged.map so React.memo can skip rebuilding rows whose props didn't change.       - \\
// - previously, every dc_profiles stream update (one per resolved Discord id, dozens per sweep)   - \\
// - rebuilt the FULL 200-line JSX of every visible row even though only one row's avatar changed. - \\
// - now the parent passes `profile = dc_profiles[user.discord_id]` per row; React.memo's shallow   - \\
// - compare means only rows whose id was in the resolve batch re-render. handlers are useCallback- - \\
// - stabilized in the parent so they don't bust the memo on unrelated state updates.                - \\
interface user_row_props {
  user                : user_view
  profile             : discord_profile | undefined
  on_view             : (user: user_view) => void
  on_delete_request   : (user: user_view) => void
  on_copy_script_key  : (key: string)     => void
  on_copy_discord_id  : (id: string)      => void
  can_manage          : boolean
}

const UserRow = memo(function UserRow({
  user,
  profile,
  on_view,
  on_delete_request,
  on_copy_script_key,
  on_copy_discord_id,
  can_manage,
}: user_row_props) {

  // - resolution precedence: live Discord proxy first, then DB cache (users.discord_username column). - \\
  // - when BOTH are empty AND we have a discord_id, render skeleton — never the "User #xxxxxx" fake. - \\
  // - avatar normalisation: legacy rows have a bare Discord hash in users.discord_avatar (the OAuth   - \\
  // - callback used to store me.avatar without expanding the URL). normalise_discord_avatar leaves    - \\
  // - already-full URLs untouched and expands bare hashes using user.discord_id.                      - \\
  const __display_name = profile?.display_name || user.display_name || ''
  const __avatar_url   = profile?.avatar_url   ?? normalise_discord_avatar(user.discord_id, user.avatar)
  const __no_dc_id     = !user.discord_id
  const __pending      = !__no_dc_id && !__display_name

  // - active-session popover: opens on hover (desktop) AND click/tap (the only path that works on - \\
  // - touch, where hover never fires). controlled so both interactions drive the same open state.  - \\
  const [session_open, set_session_open] = useState(false)

  return (
    // - onAction (even a no-op) flips react-aria's Table from "row-click toggles selection" to    - \\
    // - "row click triggers the action, selection is checkbox-only". no-op keeps focus / arrow-key - \\
    // - / a11y intact while disabling the side effect.                                              - \\
    <Table.Row id={user.id} onAction={() => {}}>

      {/* - checkbox - */}
      <Table.Cell className="pr-0">
        <Checkbox slot="selection" aria-label={`Select ${user.display_name}`}>
          <Checkbox.Control className="bg-foreground/[0.07]"><Checkbox.Indicator /></Checkbox.Control>
        </Checkbox>
      </Table.Cell>

      {/* - script key - */}
      <Table.Cell className="font-medium">
        <div className="flex items-center gap-1">
          <MarqueeKey value={user.script_key} />
          {can_manage && <Button
            isIconOnly
            size      ="sm"
            variant   ="ghost"
            aria-label="Copy Script Key"
            onPress   ={() => on_copy_script_key(user.script_key)}
          >
            <Copy size={11} color="currentColor" />
          </Button>}
        </div>
      </Table.Cell>

      {/* - member - */}
      <Table.Cell>
        {__no_dc_id ? (
          // - no discord_id. for ad-reward rows (via_reward=true) label as "Ad Reward" so the row - \\
          // - has identity even without Discord. for everything else (legacy / bot redeem with no - \\
          // - discord) fall back to "—".                                                           - \\
          <div className="flex items-center gap-3">
            <div className="size-8 rounded-lg shrink-0 bg-default/30" />
            {user.via_reward
              ? <span className="text-[13px] text-foreground/85">Ad Reward</span>
              : <span className="text-xs text-muted">—</span>}
          </div>
        ) : __pending ? (
          // - pending state: skeleton for avatar AND name. user can still copy the discord_id - \\
          // - (rendered in mono below) so they aren't blocked while we wait on Discord.        - \\
          <div className="flex items-center gap-3">
            <Badge.Anchor>
              <Skeleton className="size-8 rounded-lg shrink-0" />
              {user.active_instances > 0 && (
                <Badge color="success" size="sm" placement="bottom-right">
                  {user.active_instances}
                </Badge>
              )}
            </Badge.Anchor>
            <div className="flex flex-col gap-1 min-w-0">
              <Skeleton className="h-3 w-24 rounded" />
              <button
                type     ="button"
                title    ="Click to copy Discord ID"
                onClick  ={() => on_copy_discord_id(user.discord_id)}
                className="text-xs text-muted truncate text-left hover:text-foreground/60 transition-colors cursor-pointer font-mono"
              >
                {user.discord_id}
              </button>
            </div>
          </div>
        ) : (
          // - resolved state - \\
          <div className="flex items-center gap-3">
            <Popover isOpen={session_open} onOpenChange={set_session_open}>
              <Popover.Trigger>
                <button
                  type        ="button"
                  aria-label  ="View active sessions"
                  onMouseEnter={() => set_session_open(true)}
                  onMouseLeave={() => set_session_open(false)}
                  className   ="cursor-pointer rounded-lg p-0 bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-accent/40 transition-transform active:scale-[0.97]"
                >
                  <Badge.Anchor>
                    <UserAvatar
                      display_name={__display_name}
                      avatar      ={__avatar_url}
                      pending     ={false}
                      discord_id  ={user.discord_id}
                    />
                    {user.active_instances > 0 && (
                      <Badge color="success" size="sm" placement="bottom-right">
                        {user.active_instances}
                      </Badge>
                    )}
                  </Badge.Anchor>
                </button>
              </Popover.Trigger>
              <Popover.Content placement="top">
                <Popover.Dialog className="px-3 py-2 max-w-[15rem]">
                  <p className="text-xs">
                    {user.active_instances > 0
                      ? `This user has ${user.active_instances} instance${user.active_instances > 1 ? 's' : ''} online`
                      : 'This user has no instances online'
                    }
                  </p>
                </Popover.Dialog>
              </Popover.Content>
            </Popover>
            <div className="flex flex-col min-w-0">
              <span className="text-[13px] font-normal truncate">{__display_name}</span>
              <button
                type     ="button"
                title    ="Click to copy Discord ID"
                onClick  ={() => on_copy_discord_id(user.discord_id)}
                className="text-xs text-muted truncate text-left hover:text-foreground/60 transition-colors cursor-pointer font-mono"
              >
                {user.discord_id}
              </button>
            </div>
          </div>
        )}
      </Table.Cell>

      {/* - status - */}
      <Table.Cell>
        <UserStatusBadge status={user.status} />
      </Table.Cell>

      {/* - executions - */}
      <Table.Cell>
        <span className="text-sm text-muted">
          {user.executions.toLocaleString()}
        </span>
      </Table.Cell>

      {/* - hwid resets - */}
      <Table.Cell>
        <span className={cn(
          'text-sm',
          user.total_hwid_resets >= 3 ? 'text-warning' : 'text-muted',
        )}>
          {user.total_hwid_resets}
        </span>
      </Table.Cell>

      {/* - days left · frozen rows show the PAUSED remaining in a neutral primary tone (not the - */}
      {/* - danger/warning expiry ramp) so a paused key doesn't read as "about to expire".        - */}
      <Table.Cell>
        <span className={cn(
          'text-sm',
          user.status === 'frozen' ? 'text-primary'
          : user.days_left === null ? 'text-muted'
          : user.days_left <= 7   ? 'text-danger'
          : user.days_left <= 14  ? 'text-warning'
          :                         'text-muted',
        )}>
          {user.days_left === null ? '—' : `${user.days_left}d`}
        </span>
      </Table.Cell>

      {/* - note / ban reason - */}
      <Table.Cell className="min-w-36">
        <span className="text-xs text-muted truncate max-w-[140px] block">
          {user.status === 'banned' && user.ban_reason
            ? user.ban_reason
            : user.note || '—'
          }
        </span>
      </Table.Cell>

      {/* - actions - */}
      <Table.Cell>
        <div className="flex items-center gap-1">
          <Button
            isIconOnly
            size      ="sm"
            variant   ="tertiary"
            aria-label="View user"
            onPress   ={() => on_view(user)}
          >
            <Eye size={14} color="currentColor" />
          </Button>
          <Button
            isIconOnly
            size      ="sm"
            variant   ="danger-soft"
            aria-label="Delete user"
            onPress   ={() => on_delete_request(user)}
          >
            <TrashBinTrash size={14} color="currentColor" />
          </Button>
        </div>
      </Table.Cell>

    </Table.Row>
  )

})

// !!! PAGE !!! \\

/**
 * @description users page — per-project user management table with search + filter + pagination
 * @returns {JSX.Element}
 */
export default function UsersPage() {
  const router = useRouter()
  const { can } = useWorkspace()
  const can_manage_users = can('users_manage') || can('keys_manage')
  // - marketing hero preview: when seeded, hydrate from sample data + skip the fetch (null in app). - \\
  const __preview_seed = usePreviewSeed()

  // - api data - \\
  const [projects,  set_projects]  = useState<project_view[]>([])
  const [users,     set_users]     = useState<user_view[]>([])
  const [loading,   set_loading]   = useState(true)
  const [api_error, set_api_error] = useState<string | null>(null)

  // - delete confirm modal - \\
  const delete_state                       = useOverlayState()
  const [delete_user,    set_delete_user]    = useState<user_view | null>(null)
  const [delete_loading, set_delete_loading] = useState(false)

  // - user detail modal — opened from row click; modal owns all internal tab state + fetches - \\
  const view_state                            = useOverlayState()
  const [view_user, set_view_user]            = useState<user_view | null>(null)

  // - per-project search + filter + page + sort + selection + page-size + total state - \\
  // - `search` is the APPLIED query (drives the client filter + server fetch); `search_draft` is the - \\
  // - live input text. they only sync on Enter — typing never filters until the user commits.         - \\
  const [search,       set_search]       = useState<Record<string, string>>({})
  const [search_draft, set_search_draft] = useState<Record<string, string>>({})
  const [filter,      set_filter]      = useState<Record<string, user_status | 'all'>>({})
  const [page,        set_page]        = useState<Record<string, number>>({})
  const [sort_desc,   set_sort_desc]   = useState<Record<string, SortDescriptor>>({})
  const [selected,    set_selected]    = useState<Record<string, Selection>>({})
  const [page_size,   set_page_size]   = useState<Record<string, number>>({})
  const [total_count, set_total_count] = useState<Record<string, number>>({})

  // - manage users modal: parent only owns the overlay state + which project is targeted. - \\
  // - every internal form / loading / file ref lives inside ManageUsersModal.              - \\
  const manage_state                                 = useOverlayState()
  const [manage_project,     set_manage_project]     = useState<project_view | null>(null)

  // - add user modal (single-user whitelist). same parent-owns-overlay pattern as manage. - \\
  const add_state                                    = useOverlayState()
  const [add_project,        set_add_project]        = useState<project_view | null>(null)

  // - bulk action modal — driven by the floating BulkActionBar when table rows are selected. - \\
  const bulk_state                       = useOverlayState()
  const [bulk_kind,    set_bulk_kind]    = useState<bulk_kind | null>(null)
  const [bulk_uuid,    set_bulk_uuid]    = useState<string | null>(null)
  const [bulk_loading, set_bulk_loading] = useState(false)

  // - realtime discord profile cache, keyed by discord_id. stores the FULL profile (display_name +  - \\
  // - username + avatar_url) instead of just the avatar URL, so the Member column can show the live - \\
  // - Discord name even when the cached discord_username column in the DB is still null (e.g. row    - \\
  // - was just imported and the server-side reconcile hasn't completed yet).                          - \\
  const [dc_profiles, set_dc_profiles] = useState<Record<string, discord_profile>>({})
  // - in-flight guard. set BEFORE the network call, cleared on failure so the periodic sweep can - \\
  // - schedule another attempt. successful ids stay in this set forever (they're in dc_profiles). - \\
  const dc_fetched_ref                 = useRef<Set<string>>(new Set())
  // - retry tracking. dc_attempts_ref counts failed attempts per id; dc_retry_at_ref stores the    - \\
  // - earliest unix-ms timestamp at which the periodic sweep may retry that id (exp backoff).      - \\
  // - both reset to empty on each user_view fetch (e.g. project pagination) since refs aren't tied  - \\
  // - to React state — the sweep just consults latest values via the ref handle.                    - \\
  const dc_attempts_ref                = useRef<Map<string, number>>(new Map())
  const dc_retry_at_ref                = useRef<Map<string, number>>(new Map())
  // - latest snapshots of users + dc_profiles for the sweep to read without re-creating the         - \\
  // - interval on every render. updated by the effects below.                                       - \\
  const users_ref                      = useRef<user_view[]>([])
  const dc_profiles_ref                = useRef<Record<string, discord_profile>>({})

  // - coalescing buffer for streaming Discord profile updates. each NDJSON line previously fired   - \\
  // - one `set_dc_profiles(...)` → one full-page rerender. with 100 resolved lines per chunk that's - \\
  // - 100 page rerenders in <1s, which is what was lagging the table. now we buffer incoming      - \\
  // - profiles into a ref and flush via setTimeout 80ms — coalesces a burst into ONE state update. - \\
  // - 80ms is "fast enough to feel live" (≈12 fps for the avatar reveal) but ≫ a stream-tick gap.   - \\
  const dc_pending_ref                 = useRef<Record<string, discord_profile>>({})
  const dc_flush_timer_ref             = useRef<ReturnType<typeof setTimeout> | null>(null)

  // - hard cap on retries per id. after this, sweep skips the id; user can reload to start fresh.  - \\
  // - 8 attempts × exp backoff capped at 5 min per retry = ~10 min of effort before giving up.      - \\
  const __DC_MAX_ATTEMPTS = 8
  // - sweep cadence — every 8s scan for unresolved visible ids. tuned with the 5s initial backoff   - \\
  // - so a freshly-failed id retries on the next sweep (within ~10-15s of the failure).              - \\
  const __DC_SWEEP_MS     = 8_000
  // - exp backoff schedule per id: 5s, 15s, 45s, 90s, 180s, 300s (cap). longer than the sweep tick   - \\
  // - past the first step so persistent-failure ids naturally skip multiple sweeps before retrying.   - \\
  const __DC_BACKOFF_MS   = [5_000, 15_000, 45_000, 90_000, 180_000, 300_000]
  // - max ids per batch request. matches the server-side cap so a single sweep with N>500 unresolved - \\
  // - ids gets chunked into multiple batches instead of being rejected wholesale with 422.            - \\
  const __DC_BATCH_CAP    = 500
  // - hard timeout per stream fetch. without this, a stuck server-side stream (e.g. Discord hangs    - \\
  // - mid-retry, or proxy buffering) leaves the client holding ids in dc_fetched_ref forever and the  - \\
  // - sweep finds nothing eligible. 30s is generous for a 50-id batch given the bounded server retry. - \\
  const __DC_FETCH_TIMEOUT_MS = 30_000

  // - schedule the next retry for an id that failed to resolve. delay comes from __DC_BACKOFF_MS    - \\
  // - (5s → 5min). after __DC_MAX_ATTEMPTS the id is left alone until the page reloads (the refs    - \\
  // - reset on next user_list fetch via project pagination).                                         - \\
  const __schedule_dc_retry = (id: string) => {

    const __att     = dc_attempts_ref.current.get(id) ?? 0
    const __new_att = __att + 1
    dc_attempts_ref.current.set(id, __new_att)
    if (__new_att >= __DC_MAX_ATTEMPTS) return
    const __delay = __DC_BACKOFF_MS[Math.min(__att, __DC_BACKOFF_MS.length - 1)]
    dc_retry_at_ref.current.set(id, Date.now() + __delay)

  }

  // - canonical Discord-profile fetcher. consumes the NDJSON stream from /discord/user/details,     - \\
  // - updating dc_profiles per line as each id resolves. cache + DB + neg-cache hits arrive first    - \\
  // - (instantly), then Discord-fetched profiles trickle in over the request's lifetime — so the    - \\
  // - Member column populates progressively instead of waiting for the full batch.                   - \\
  const __fetch_dc_profiles = async (ids: string[]) => {

    const to_fetch = [...new Set(
      ids.filter(id =>
        id.length > 0 &&
        !dc_fetched_ref.current.has(id) &&
        !dc_profiles_ref.current[id],
      ),
    )]
    if (to_fetch.length === 0) return

    // - chunk into batches of __DC_BATCH_CAP so a single sweep with N>500 unresolved ids doesn't 422 - \\
    // - against the server-side cap. each chunk is its own streamed request.                          - \\
    for (let __i = 0; __i < to_fetch.length; __i += __DC_BATCH_CAP) {
      const __chunk = to_fetch.slice(__i, __i + __DC_BATCH_CAP)

      // - mark every requested id as "in flight" up-front so concurrent renders / sweeps don't refire - \\
      // - the same batch. resolved ids stay in this set forever; missed ids get cleared per-line below. - \\
      __chunk.forEach(id => dc_fetched_ref.current.add(id))
      // - track which chunk ids the stream actually mentioned. anything left over after stream close   - \\
      // - is treated as a hard miss (e.g. server crashed mid-stream). avoids stuck dc_fetched_ref slots. - \\
      const __seen_in_stream = new Set<string>()

      // - 30s ceiling on the whole streamed exchange. AbortSignal.timeout aborts the underlying fetch + - \\
      // - reader, which fires the catch block below and frees in-flight slots so the sweep can retry.    - \\
      const __abort = AbortSignal.timeout(__DC_FETCH_TIMEOUT_MS)
      try {
        const res = await csrf_fetch('/api/v3/discord/user/details', {
          method : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body   : JSON.stringify({ ids: __chunk }),
          signal : __abort,
        })

        // - non-2xx (auth / rate-limit / validation) is the JSON-envelope fallback. server only      - \\
        // - returns NDJSON on 200, so on 4xx/5xx the body parses as a normal err_response envelope.   - \\
        if (!res.ok || !res.body) {
          for (const id of __chunk) {
            dc_fetched_ref.current.delete(id)
            __schedule_dc_retry(id)
          }
          continue
        }

        // - stream reader loop. each line of the body is one JSON object; we accumulate bytes into a - \\
        // - buffer and slice off complete lines via newline-finding. the trailing partial (no \n yet) - \\
        // - stays in the buffer until the next chunk arrives. fully complete on `done`.                - \\
        const __reader  = res.body.getReader()
        const __decoder = new TextDecoder()
        let   __buffer  = ''
        while (true) {
          const { value, done } = await __reader.read()
          if (done) break
          __buffer += __decoder.decode(value, { stream: true })

          let __nl: number
          while ((__nl = __buffer.indexOf('\n')) >= 0) {
            const __line = __buffer.slice(0, __nl).trim()
            __buffer     = __buffer.slice(__nl + 1)
            if (!__line) continue
            __handle_stream_line(__line, __seen_in_stream)
          }
        }
        // - flush any trailing line without a newline (server forgot to close the last with \n). - \\
        const __tail = __buffer.trim()
        if (__tail) __handle_stream_line(__tail, __seen_in_stream)

        // - cleanup: any chunk id the stream never mentioned is a hard miss (server crash / abort). - \\
        // - free in-flight slot + schedule retry so the sweep gets another shot.                      - \\
        for (const id of __chunk) {
          if (__seen_in_stream.has(id)) continue
          if (dc_profiles_ref.current[id]) continue
          dc_fetched_ref.current.delete(id)
          __schedule_dc_retry(id)
        }
      } catch {
        // - hard failure (network / CSRF / stream abort): everything in this chunk is missed. - \\
        for (const id of __chunk) {
          if (dc_profiles_ref.current[id])    continue
          if (__seen_in_stream.has(id))       continue  // - partial success before the throw - \\
          dc_fetched_ref.current.delete(id)
          __schedule_dc_retry(id)
        }
      }
    }

  }

  // - flush all profiles accumulated in dc_pending_ref into the React state in a single setter call. - \\
  // - called by the throttle timer after 80ms idle, OR synchronously on unmount via the effect below. - \\
  const __flush_dc_profiles = () => {
    dc_flush_timer_ref.current = null
    const __buf = dc_pending_ref.current
    const __keys = Object.keys(__buf)
    if (__keys.length === 0) return
    dc_pending_ref.current = {}
    set_dc_profiles(prev => ({ ...prev, ...__buf }))
  }

  // - enqueue a single resolved profile for the next flush. first call schedules the flush; subsequent - \\
  // - calls within the 80ms window just append to the buffer. coalesces N stream lines into 1 rerender. - \\
  const __enqueue_dc_profile = (id: string, profile: discord_profile) => {
    dc_pending_ref.current[id] = profile
    if (dc_flush_timer_ref.current !== null) return
    dc_flush_timer_ref.current = setTimeout(__flush_dc_profiles, 80)
  }

  // - handle one NDJSON line from the streaming /discord/user/details response. line shape is one of: - \\
  // -   { id: string, user: discord_profile }  — resolved (LRU/DB/neg/fresh)                            - \\
  // -   { id: string, error: string         }  — fetch failed (429/network/etc); will retry later        - \\
  // - any malformed JSON or missing id is silently ignored. caller passes a set to track which ids      - \\
  // - were mentioned so trailing cleanup can rescue ids the stream never emitted at all.                 - \\
  const __handle_stream_line = (raw: string, seen_in_stream: Set<string>) => {
    let parsed: { id?: string; user?: discord_profile; error?: string } | null = null
    try { parsed = JSON.parse(raw) }
    catch { return }
    if (!parsed || typeof parsed.id !== 'string') return

    seen_in_stream.add(parsed.id)

    if (parsed.user) {
      // - resolved (or synthetic for 404). buffer the update + clear retry bookkeeping. - \\
      __enqueue_dc_profile(parsed.id, parsed.user)
      dc_attempts_ref.current.delete(parsed.id)
      dc_retry_at_ref.current.delete(parsed.id)
      return
    }

    // - error line: server tried Discord, got a non-404 failure (429/5xx/network). schedule retry. - \\
    dc_fetched_ref.current.delete(parsed.id)
    __schedule_dc_retry(parsed.id)
  }

  // - back-compat shim: callers that have a user_view[] handy (initial load, refetch_project) keep - \\
  // - using this name. just forwards the discord_ids to __fetch_dc_profiles.                        - \\
  const __fetch_dc_avatars = (user_list: user_view[]) => {
    __fetch_dc_profiles(user_list.map(u => u.discord_id))
  }

  // - fetch from api on mount. server-side pagination is the default — request only the first    - \\
  // - __page_size_default rows per project so the dashboard doesn't pull every user up-front. each  - \\
  // - project's `total` in the response is the un-sliced count, so is_server_side(uuid) (= total > - \\
  // - 70) and the pagination footer compute correctly even though prod_usrs is already sliced.       - \\
  useEffect(() => {
    // - preview: hydrate from the sample payload + skip the network (and the discord-avatar sweep, - \\
    // -  since seeded rows carry no discord_id). identical mapping \u2192 identical UI.                   - \\
    if (__preview_seed?.users) {
      const __proj = __preview_seed.users.proj
      set_projects(__proj.map(map_project))
      set_users(__proj.flatMap(p => p.prod_usrs.map(u => map_user(u, p.uuid))))
      const __totals: Record<string, number> = {}
      for (const p of __proj) __totals[p.uuid] = p.total ?? p.prod_usrs.length
      set_total_count(__totals)
      // - seed discord profiles directly (name + pfp) so the Member column renders without any   - \\
      // -  network, and the avatar-resolve sweep skips every seeded id (already "resolved").       - \\
      const __profiles: Record<string, discord_profile> = {}
      for (const p of __proj) for (const u of p.prod_usrs) {
        if (!u.user_discord_id) continue
        __profiles[u.user_discord_id] = {
          id: u.user_discord_id, username: u.user_dc_username, display_name: u.user_dc_username,
          avatar_url: u.user_dc_av ?? '', banner_url: null, accent_color: null, banner_color: null, badges: [],
        }
      }
      set_dc_profiles(__profiles)
      set_loading(false)
      return
    }
    const load = async () => {
      try {
        const res  = await fetch(`/api/v3/projects/users?from=1-${__page_size_default}`)
        const json = await res.json() as { success: boolean; data: { proj: proj_users_item[] } }
        if (!res.ok || !json.success || !json.data) { set_api_error('Failed to load users'); return }
        set_projects(json.data.proj.map(map_project))
        const mapped = json.data.proj.flatMap(p => p.prod_usrs.map(u => map_user(u, p.uuid)))
        set_users(mapped)
        const __totals: Record<string, number> = {}
        for (const p of json.data.proj) __totals[p.uuid] = p.total ?? p.prod_usrs.length
        set_total_count(__totals)
        __fetch_dc_avatars(mapped)
      } catch {
        set_api_error('Network error \u2014 could not load users')
      } finally {
        set_loading(false)
      }
    }
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [__preview_seed])

  // - keep refs in sync with latest state so the sweep interval (created once on mount) always reads - \\
  // - the freshest values without restarting itself on every render.                                  - \\
  useEffect(() => { users_ref.current        = users        }, [users])
  useEffect(() => { dc_profiles_ref.current  = dc_profiles  }, [dc_profiles])

  // - on unmount: drain any pending dc_profile buffer + clear the throttle timer so we don't fire - \\
  // - setState on an unmounted component or leak a timer past the page transition.                  - \\
  useEffect(() => {
    return () => {
      if (dc_flush_timer_ref.current !== null) {
        clearTimeout(dc_flush_timer_ref.current)
        dc_flush_timer_ref.current = null
      }
      dc_pending_ref.current = {}
    }
  }, [])

  // - periodic retry sweep. every __DC_SWEEP_MS, scan the currently-loaded users for ids that:        - \\
  // -   1. have a discord_id                                                                          - \\
  // -   2. don't yet have a profile in dc_profiles                                                     - \\
  // -   3. are NOT currently in flight (dc_fetched_ref)                                                - \\
  // -   4. haven't exhausted __DC_MAX_ATTEMPTS                                                          - \\
  // -   5. have an elapsed backoff window                                                              - \\
  // - the in-flight check (#3) is the key thing that prevents the request flood — previously the sweep - \\
  // - would queue in-flight ids and rely on the fetcher's internal dedup, which still spent CPU + leaked - \\
  // - log lines. now the sweep produces ONLY ids that will actually result in a network call.            - \\
  useEffect(() => {
    // - preview seeds profiles directly → no avatars to resolve, so skip the network sweep entirely. - \\
    if (__preview_seed?.users) return
    const __iv = setInterval(() => {
      const __now      = Date.now()
      const __to_retry: string[] = []
      const __seen     = new Set<string>()
      let   __total_unresolved = 0
      let   __in_flight        = 0
      let   __backoff_pending  = 0
      let   __exhausted        = 0
      for (const u of users_ref.current) {
        if (!u.discord_id)                         continue
        if (__seen.has(u.discord_id))              continue
        __seen.add(u.discord_id)
        if (dc_profiles_ref.current[u.discord_id]) continue   // - resolved - \\
        __total_unresolved++
        if (dc_fetched_ref.current.has(u.discord_id)) { __in_flight++;       continue }
        const __att = dc_attempts_ref.current.get(u.discord_id) ?? 0
        if (__att >= __DC_MAX_ATTEMPTS)             { __exhausted++;        continue }
        const __next = dc_retry_at_ref.current.get(u.discord_id) ?? 0
        if (__now < __next)                         { __backoff_pending++;  continue }
        __to_retry.push(u.discord_id)
      }
      // - log every tick when there's ANYTHING unresolved (firing or not). previously the log only - \\
      // - ran when ids were eligible, which hid the case where the sweep was running but everything  - \\
      // - was stuck in-flight or backoff — looking like the sweep just never ticked. dev-only so the - \\
      // - production console stays clean.                                                              - \\
      if (__total_unresolved > 0 && process.env.NODE_ENV !== 'production') {
        console.log(
          `[ dc-sweep ] ${__to_retry.length > 0 ? `firing ${__to_retry.length}` : 'idle'} · ` +
          `unresolved=${__total_unresolved} in_flight=${__in_flight} backoff=${__backoff_pending} exhausted=${__exhausted}`,
        )
      }
      if (__to_retry.length > 0) {
        void __fetch_dc_profiles(__to_retry)
      }
    }, __DC_SWEEP_MS)
    return () => clearInterval(__iv)
  // - eslint-disable-next-line react-hooks/exhaustive-deps : sweep only mounts once; reads refs. - \\
  }, [])

  // - refetch a single project's user slice (server-side pagination for large projects) - \\
  const refetch_project = async (project_uuid: string, from_start: number, from_end: number, search_query?: string) => {

    try {
      const __params = new URLSearchParams({ from: `${from_start}-${from_end}` })
      if (search_query && search_query.trim().length >= 2) {
        __params.set('_search', search_query.trim())
      }
      const __url = `/api/v3/projects/${project_uuid}/users?${__params}`
      const res  = await fetch(__url)
      const json = await res.json() as { success: boolean; data: { proj: proj_users_item[] } }
      if (!res.ok || !json.success || !json.data) { toast.danger('Failed to load page'); return }
      const __proj = json.data.proj.find(p => p.uuid === project_uuid)
      if (!__proj) return
      const mapped = __proj.prod_usrs.map(u => map_user(u, project_uuid))
      // - replace ONLY this project's users in state - \\
      set_users(prev => [
        ...prev.filter(u => u.project_uuid !== project_uuid),
        ...mapped,
      ])
      set_total_count(prev => ({ ...prev, [project_uuid]: __proj.total ?? __proj.prod_usrs.length }))
      __fetch_dc_avatars(mapped)
    } catch {
      toast.danger('Network error')
    }

  }

  // - search apply: triggered on Enter only. commits the draft → applied query (which the client    - \\
  // - filter reads), resets pagination to page 1, and refetches server-side with the same query.     - \\
  const handle_server_search = (project_uuid: string) => {

    const q = get_search_draft(project_uuid)
    set_search(prev => ({ ...prev, [project_uuid]: q }))
    reset_page(project_uuid)
    const __ps = get_page_size(project_uuid)
    void refetch_project(project_uuid, 1, __ps, q)

  }

  // - per-row: delete user - \\
  const handle_delete_user = async () => {

    if (!delete_user) return
    set_delete_loading(true)
    try {
      const res  = await csrf_fetch(`/api/v3/projects/${delete_user.project_uuid}/users/${delete_user.id}`, {
        method: 'DELETE',
      })
      const json = await res.json()
      if (!json.success) { toast.danger(json.error ?? 'Failed to delete user'); return }
      toast.success('User deleted')
      set_users(prev => prev.filter(u => u.id !== delete_user.id))
      set_total_count(prev => ({ ...prev, [delete_user.project_uuid]: Math.max(0, (prev[delete_user.project_uuid] ?? 1) - 1) }))
      delete_state.close()
    } catch {
      toast.danger('Network error')
    } finally {
      set_delete_loading(false)
    }

  }

  // !!! BULK ACTIONS (selection-driven) !!! \\

  // - resolve the selected row ids for a project. react-aria Selection is either 'all' or a Set of   - \\
  // - row keys (= user.id). 'all' maps to every currently-loaded user of that project.               - \\
  const bulk_selected_ids = (project_uuid: string): string[] => {
    const sel  = selected[project_uuid]
    const rows = users.filter(u => u.project_uuid === project_uuid)
    if (sel === 'all')      return rows.map(r => r.id)
    if (sel instanceof Set) return rows.filter(r => sel.has(r.id)).map(r => r.id)
    return []
  }

  // - first project with a live selection drives the floating bar (selection is per-project, but only - \\
  // - one bar shows at a time). - \\
  const bulk_active_uuid  = projects.find(p => bulk_selected_ids(p.uuid).length > 0)?.uuid ?? null
  const bulk_active_count = bulk_active_uuid ? bulk_selected_ids(bulk_active_uuid).length : 0

  // - bounded-concurrency runner: keeps at most `limit` requests in flight, tallies ok/fail. - \\
  const bulk_run_pool = async (ids: string[], limit: number, fn: (id: string) => Promise<boolean>) => {

    let ok = 0, fail = 0, cursor = 0
    const worker = async () => {
      while (cursor < ids.length) {
        const id = ids[cursor++]
        try { (await fn(id)) ? ok++ : fail++ } catch { fail++ }
      }
    }
    await Promise.all(Array.from({ length: Math.min(limit, ids.length) }, worker))
    return { ok, fail }

  }

  const bulk_verb: Record<bulk_kind, string> = {
    compensate: 'compensated',
    note      : 'updated',
    freeze    : 'frozen',
    unfreeze  : 'unfrozen',
    delete    : 'deleted',
    shutdown  : 'shut down',
    message   : 'messaged',
  }

  // - open the input modal for a given action against the active project's selection - \\
  const handle_bulk_open = (kind: bulk_kind) => {
    if (!bulk_active_uuid) return
    set_bulk_uuid(bulk_active_uuid)
    set_bulk_kind(kind)
    bulk_state.open()
  }

  // - clear the active project's selection (hides the bar) - \\
  const handle_bulk_clear = () => {
    if (!bulk_active_uuid) return
    set_selected(prev => ({ ...prev, [bulk_active_uuid]: new Set() }))
  }

  // - run a bulk action: loop the selected ids over the matching per-user endpoint, then refetch. - \\
  const handle_bulk_submit = async (kind: bulk_kind, params: bulk_params) => {

    if (!bulk_uuid) return
    const uuid     = bulk_uuid
    const rows     = users.filter(u => u.project_uuid === uuid)
    const by_id    = new Map(rows.map(u => [u.id, u]))
    let   ids      = bulk_selected_ids(uuid)

    // - shutdown / message only make sense for users with an active session - \\
    if (kind === 'shutdown' || kind === 'message') ids = ids.filter(id => by_id.get(id)?.is_online)

    if (ids.length === 0) {
      toast.danger(kind === 'shutdown' || kind === 'message' ? 'No selected users are online' : 'No users selected')
      return
    }

    // - freeze / unfreeze go through ONE batch endpoint (not the per-user pool below) — the server    - \\
    // - RPC-updates every id in a single query and force-expires their live sessions server-side.     - \\
    if (kind === 'freeze' || kind === 'unfreeze') {
      set_bulk_loading(true)
      let ok = 0
      try {
        const res = await csrf_fetch(`/api/v3/projects/${uuid}/users/freeze`, {
          method : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body   : JSON.stringify({ user_ids: ids, frozen: kind === 'freeze' }),
        })
        const j = await res.json()
        if (j.success) ok = j.data?.affected ?? ids.length
        else           toast.danger(j.error ?? `Failed to ${kind} keys`)
      } catch {
        toast.danger(`Failed to ${kind} keys`)
      }
      set_bulk_loading(false)
      bulk_state.close()
      set_selected(prev => ({ ...prev, [uuid]: new Set() }))
      if (ok > 0) toast.success(`${ok} ${bulk_verb[kind]}`)
      const cur = get_page(uuid)
      const ps  = get_page_size(uuid)
      void refetch_project(uuid, (cur - 1) * ps + 1, cur * ps)
      return
    }

    set_bulk_loading(true)
    const now_s = Math.floor(Date.now() / 1000)

    const call_one = async (id: string): Promise<boolean> => {

      let res: Response
      if (kind === 'compensate') {
        const base = Math.max(now_s, by_id.get(id)?.key_expire ?? now_s)
        const next = base + (params.days ?? 0) * 86400
        res = await csrf_fetch(`/api/v3/projects/${uuid}/users/${id}`, {
          method : 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body   : JSON.stringify({ key_expire: next }),
        })
      } else if (kind === 'note') {
        res = await csrf_fetch(`/api/v3/projects/${uuid}/users/${id}`, {
          method : 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body   : JSON.stringify({ note: params.note ?? '' }),
        })
      } else if (kind === 'delete') {
        res = await csrf_fetch(`/api/v3/projects/${uuid}/users/${id}`, { method: 'DELETE' })
      } else if (kind === 'shutdown') {
        const q = new URLSearchParams()
        if (params.desc) q.set('message', params.desc)
        res = await csrf_fetch(`/api/v3/projects/${uuid}/users/${id}/shutdown?${q}`, { method: 'POST' })
      } else {
        const q = new URLSearchParams()
        if (params.title) q.set('title', params.title)
        q.set('message', params.desc ?? '')
        res = await csrf_fetch(`/api/v3/projects/${uuid}/users/${id}/message?${q}`, { method: 'POST' })
      }
      try { const j = await res.json(); return !!j.success } catch { return res.ok }

    }

    const { ok, fail } = await bulk_run_pool(ids, 5, call_one)

    set_bulk_loading(false)
    bulk_state.close()
    set_selected(prev => ({ ...prev, [uuid]: new Set() }))
    toast[fail === 0 ? 'success' : 'danger'](`${ok} ${bulk_verb[kind]}${fail ? ` · ${fail} failed` : ''}`)

    // - refresh the project's current page so expiry / note / removed rows reflect immediately - \\
    const cur = get_page(uuid)
    const ps  = get_page_size(uuid)
    void refetch_project(uuid, (cur - 1) * ps + 1, cur * ps)

  }

  // - stable per-row handlers for the memoized <UserRow>. wrapping in useCallback means UserRow's   - \\
  // - React.memo shallow compare doesn't bust on every parent rerender → only rows whose `user` or  - \\
  // - `profile` props actually changed re-render. on_copy_* read no React state so they stay stable; - \\
  // - on_view + on_delete_request only depend on stable state setters (set_view_user, delete_state,  - \\
  // - set_delete_user), hence empty deps.                                                              - \\
  const handle_view = useCallback((u: user_view) => {
    set_view_user(u)
    view_state.open()
  }, [view_state])
  const handle_delete_request = useCallback((u: user_view) => {
    set_delete_user(u)
    delete_state.open()
  }, [delete_state])
  const handle_copy_script_key = useCallback((key: string) => {
    navigator.clipboard.writeText(key)
  }, [])
  const handle_copy_discord_id = useCallback((id: string) => {
    navigator.clipboard.writeText(id)
    toast.success('Discord ID copied')
  }, [])

  const get_search       = (uuid: string) => search[uuid]       ?? ''
  const get_search_draft = (uuid: string) => search_draft[uuid] ?? ''
  const get_filter    = (uuid: string) => filter[uuid]      ?? 'all'
  const get_page      = (uuid: string) => page[uuid]        ?? 1
  const get_page_size = (uuid: string) => page_size[uuid]   ?? __page_size_default
  const get_total     = (uuid: string) => total_count[uuid] ?? 0
  const is_server_side = (uuid: string) => get_total(uuid)  > 70

  const reset_page = (uuid: string) => set_page(prev => ({ ...prev, [uuid]: 1 }))

  const all_filtered = (project_uuid: string) => {
    const q = get_search(project_uuid).toLowerCase()
    const f = get_filter(project_uuid)
    return users.filter(u => {
      if (u.project_uuid !== project_uuid)                                                return false
      if (f !== 'all' && u.status !== f)                                                 return false
      // - match the same columns the server search hits (discord + key + note). without script_key   - \\
      // - here, reward/unclaimed keys (empty discord fields) get dropped client-side even though the  - \\
      // - server returned them — looked like "key exists but dashboard can't find it".                - \\
      if (q &&
          !u.display_name.toLowerCase().includes(q) &&
          !u.discord_id.toLowerCase().includes(q) &&
          !u.script_key.toLowerCase().includes(q) &&
          !(u.note ?? '').toLowerCase().includes(q))                                      return false
      return true
    })
  }

  // - loading skeleton — mirrors current responsive layout (mobile-first toolbar, breakpoint-hidden columns) - \\
  if (loading) {
    return (
      <div className="space-y-6">

        {/* - page header - */}
        <div className="flex items-center gap-2.5">
          <UserRounded size={18} color="currentColor" className="text-foreground/50" />
          <span className="text-base font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>Users</span>
        </div>

        {/* - two project cards - */}
        {[4, 3].map((row_count, ci) => (
          <Card key={ci}>

            {/* - card header — stacked on mobile, inline on sm+ - */}
            <Card.Header>
              <div className="flex flex-row items-center justify-between w-full gap-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-40 max-w-[60%] rounded-md" />
                  <Skeleton className="h-3 w-full max-w-[16rem] rounded-md opacity-60" />
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Skeleton className="h-8 w-24 rounded-full" />
                  <Skeleton className="h-8 w-8  rounded-md" />
                </div>
              </div>
            </Card.Header>

            {/* - toolbar — search row above selects row on mobile, inline on sm+ - */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 px-4 py-3 border-b border-foreground/[0.05]">
              <Skeleton className="h-9 w-full sm:flex-1 sm:max-w-[260px] rounded-lg" />
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <Skeleton className="h-9 flex-1 sm:flex-none sm:w-40 rounded-lg" />
                <Skeleton className="h-9 flex-1 sm:flex-none sm:w-32 rounded-lg" />
              </div>
            </div>

            {/* - table — column / cell visibility matches the live table breakpoints - */}
            <Card.Content className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">

                  <thead>
                    <tr className="border-b border-foreground/[0.05]">
                      <th className="w-8 px-3 py-3"><Skeleton className="size-4 rounded" /></th>
                      <th className="px-3 py-3 text-left"><Skeleton className="h-3 w-16 rounded" /></th>
                      <th className="px-3 py-3 text-left"><Skeleton className="h-3 w-14 rounded" /></th>
                      <th className="px-3 py-3 text-left"><Skeleton className="h-3 w-12 rounded" /></th>
                      <th className="px-3 py-3 text-left"><Skeleton className="h-3 w-16 rounded" /></th>
                      <th className="px-3 py-3 text-left"><Skeleton className="h-3 w-20 rounded" /></th>
                      <th className="px-3 py-3 text-left"><Skeleton className="h-3 w-14 rounded" /></th>
                      <th className="px-3 py-3 text-left"><Skeleton className="h-3 w-20 rounded" /></th>
                      <th className="px-3 py-3" />
                    </tr>
                  </thead>

                  <tbody>
                    {Array.from({ length: row_count }).map((_, ri) => (
                      <tr key={ri} className="border-b border-foreground/[0.04] last:border-0">
                        <td className="px-3 py-3"><Skeleton className="size-4 rounded" /></td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-1">
                            <Skeleton className="h-3 w-[120px] rounded" />
                            <Skeleton className="size-6 rounded-md" />
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-3">
                            <Skeleton className="size-8 rounded-lg shrink-0" />
                            <div className="space-y-1.5">
                              <Skeleton className="h-3 w-20 rounded" />
                              <Skeleton className="h-2.5 w-24 rounded opacity-60" />
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3"><Skeleton className="h-5 w-20 rounded-full" /></td>
                        <td className="px-3 py-3"><Skeleton className="h-3 w-10 rounded" /></td>
                        <td className="px-3 py-3"><Skeleton className="h-3 w-4  rounded" /></td>
                        <td className="px-3 py-3"><Skeleton className="h-3 w-8  rounded" /></td>
                        <td className="px-3 py-3"><Skeleton className="h-3 w-28 rounded" /></td>
                        <td className="px-3 py-3">
                          <div className="flex items-center justify-end gap-1">
                            <Skeleton className="size-7 rounded-md" />
                            <Skeleton className="size-7 rounded-md" />
                            <Skeleton className="size-7 rounded-md" />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>

                </table>
              </div>
            </Card.Content>

          </Card>
        ))}

      </div>
    )
  }

  // - error state - \\
  if (api_error) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-2.5">
          <UserRounded size={18} color="currentColor" className="text-foreground/50" />
          <span className="text-base font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>Users</span>
        </div>
        <Card>
          <Card.Content className="px-5 py-14 text-center">
            <p className="text-sm text-danger/70">{api_error}</p>
          </Card.Content>
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-6">

      {/* - page header - */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <UserRounded size={18} color="currentColor" className="text-foreground/50" />
          <span className="text-base font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
            Users
          </span>
        </div>
      </div>

      {/* - empty state — no projects yet - */}
      {projects.length === 0 && (
        <Card>
          <Card.Content className="flex flex-col items-center justify-center gap-4 py-16">
            <div className="flex items-center justify-center w-12 h-12 rounded-2xl bg-foreground/[0.04]">
              <FolderError weight="Linear" size={22} color="currentColor" className="text-foreground/20" />
            </div>
            <div className="text-center">
              <p className="text-sm font-medium text-foreground/50">No projects yet</p>
              <p className="text-xs text-foreground/25 mt-1">Create a project to start managing your whitelisted users</p>
            </div>
            <Button variant="primary" size="sm" onPress={() => router.push('/project')}>
              <AddCircle size={13} color="currentColor" />
              Add Project
            </Button>
          </Card.Content>
        </Card>
      )}

      {/* - project blocks - */}
      {projects.map(project => {
        const uuid       = project.uuid
        const filtered   = all_filtered(uuid)
        const all_users  = users.filter(u => u.project_uuid === uuid)
        const cur_page   = get_page(uuid)
        const psize      = get_page_size(uuid)
        const total      = get_total(uuid)
        const server     = is_server_side(uuid)
        const total_pgs  = server
          ? Math.max(1, Math.ceil(total / psize))
          : Math.max(1, Math.ceil(filtered.length / psize))
        const sd         = sort_desc[uuid] ?? { column: 'username', direction: 'ascending' as const }
        const sorted     = [...filtered].sort((a, b) => {
          const col = __sort_key[sd.column as string] ?? 'display_name'
          const fa  = String(a[col] ?? '')
          const fb  = String(b[col] ?? '')
          let   cmp = fa.localeCompare(fb, undefined, { numeric: true })
          if (sd.direction === 'descending') cmp *= -1
          return cmp
        })
        // - server-side: data is already pre-sliced by API. client-side: slice locally. - \\
        const paged = server
          ? sorted
          : sorted.slice((cur_page - 1) * psize, cur_page * psize)
        const from  = (server ? total : filtered.length) === 0 ? 0 : (cur_page - 1) * psize + 1
        const to    = server
          ? Math.min(cur_page * psize, total)
          : Math.min(cur_page * psize, filtered.length)

        // - server-side page change → refetch slice; client-side → just update local state - \\
        const change_page = (next: number) => {
          set_page(prev => ({ ...prev, [uuid]: next }))
          if (server) {
            const start = (next - 1) * psize + 1
            const end   = next * psize
            void refetch_project(uuid, start, end)
          }
        }

        // - page size change resets to page 1 and triggers refetch when server-side - \\
        const change_page_size = (next: number) => {
          set_page_size(prev => ({ ...prev, [uuid]: next }))
          set_page(prev => ({ ...prev, [uuid]: 1 }))
          if (total > 70) {
            void refetch_project(uuid, 1, next)
          }
        }

        return (
          <Card key={uuid}>

            {/* - project header - */}
            <Card.Header>
              <div className="flex flex-row items-center justify-between w-full gap-3">
                <div className="min-w-0 flex-1">
                  <Card.Title className="truncate" style={{ letterSpacing: '-0.3px' }}>{project.name}</Card.Title>
                  {/* - uuid clips with a right-edge gradient fade — self-adapting: the fade only shows when - */}
                  {/* - the id is too long to fit, leaving the action buttons room on the right. webkit      - */}
                  {/* - prefix is required for the mask on iOS Safari.                                        - */}
                  <Card.Description className="mt-0.5 overflow-hidden whitespace-nowrap [mask-image:linear-gradient(to_right,black_calc(100%_-_1.5rem),transparent)] [-webkit-mask-image:linear-gradient(to_right,black_calc(100%_-_1.5rem),transparent)]">{project.uuid}</Card.Description>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {can_manage_users && <Button
                    variant="primary"
                    size   ="sm"
                    onPress={() => { set_add_project(project); add_state.open() }}
                  >
                    <svg width="7" height="7" viewBox="0 0 7 7" fill="none" aria-hidden="true">
                      <path d="M3.5 1v5M1 3.5h5" stroke="currentColor" strokeWidth="0.9" strokeLinecap="round"/>
                    </svg>
                    Add Users
                  </Button>}
                  {can_manage_users && <Dropdown>
                    <Button isIconOnly variant="ghost" size="sm" aria-label="Project actions">
                      <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
                        <circle cx="3"   cy="7.5" r="1.3" fill="currentColor" opacity="0.45" />
                        <circle cx="7.5" cy="7.5" r="1.3" fill="currentColor" opacity="0.45" />
                        <circle cx="12"  cy="7.5" r="1.3" fill="currentColor" opacity="0.45" />
                      </svg>
                    </Button>
                    <Dropdown.Popover placement="bottom end">
                      <Dropdown.Menu onAction={key => {
                        if (key === 'manage') { set_manage_project(project); manage_state.open() }
                      }}>
                        <Dropdown.Item id="manage"        textValue="Manage Users">   <Label>Manage Users</Label>   </Dropdown.Item>
                        <Dropdown.Item id="delete-unused" textValue="Delete Unused" variant="danger"><Label>Delete Unused</Label></Dropdown.Item>
                      </Dropdown.Menu>
                    </Dropdown.Popover>
                  </Dropdown>}
                </div>
              </div>
            </Card.Header>

            {/* - toolbar — search + filters. no horizontal pad so it lines up with the card header. - */}
            <div className="flex flex-row items-center gap-2">

              {/* - search (grows to fill, capped at 260 on sm+) - */}
              <div className="relative flex-1 min-w-0 sm:max-w-[260px]">
                <svg
                  width="13" height="13" viewBox="0 0 13 13" fill="none"
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none text-foreground/25"
                >
                  <circle cx="5.5" cy="5.5" r="4"  stroke="currentColor" strokeWidth="1.3" />
                  <path   d="M9 9L12 12"           stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                </svg>
                <Input
                  aria-label="Search users"
                  placeholder="Search users..."
                  value={get_search_draft(uuid)}
                  onChange={e => set_search_draft(prev => ({ ...prev, [uuid]: e.target.value }))}
                  onKeyDown={e => {
                    if (e.key === 'Enter') handle_server_search(uuid)
                  }}
                  className="pl-7 w-full rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.08]"
                />
              </div>

              {/* - selects: always to the right of search. icon-only on mobile, full label on sm+. - */}
              <div className="flex items-center gap-2 shrink-0">

                {/* - status filter - */}
                <Select
                  aria-label       ="Status filter"
                  selectedKey      ={get_filter(uuid)}
                  onSelectionChange={key => {
                    if (!key) return
                    set_filter(prev => ({ ...prev, [uuid]: key as user_status | 'all' }))
                    reset_page(uuid)
                  }}
                  className="shrink-0 w-auto sm:w-40"
                >
                  <Select.Trigger className="rounded-full aspect-square px-0 justify-center sm:aspect-auto sm:px-3 sm:justify-between bg-foreground/[0.06] hover:bg-foreground/[0.09] whitespace-nowrap">
                    <Filter size={16} className="sm:hidden" />
                    <Select.Value     className="hidden sm:block" />
                    <Select.Indicator className="hidden sm:flex" />
                  </Select.Trigger>
                  <Select.Popover className="min-w-44">
                    <ListBox>
                      <ListBox.Item id="all"         textValue="All Status" >All Status  <ListBox.ItemIndicator /></ListBox.Item>
                      <ListBox.Item id="whitelisted" textValue="Whitelisted">Whitelisted <ListBox.ItemIndicator /></ListBox.Item>
                      <ListBox.Item id="frozen"      textValue="Frozen"     >Frozen      <ListBox.ItemIndicator /></ListBox.Item>
                      <ListBox.Item id="hwid_reset"  textValue="HWID Reset" >HWID Reset  <ListBox.ItemIndicator /></ListBox.Item>
                      <ListBox.Item id="banned"      textValue="Banned"     >Banned      <ListBox.ItemIndicator /></ListBox.Item>
                    </ListBox>
                  </Select.Popover>
                </Select>

                {/* - page size selector - */}
                <Select
                  aria-label       ="Rows per page"
                  selectedKey      ={String(get_page_size(uuid))}
                  onSelectionChange={key => {
                    if (!key) return
                    change_page_size(Number(key))
                  }}
                  className="shrink-0 w-auto sm:w-32"
                >
                  <Select.Trigger className="rounded-full aspect-square px-0 justify-center sm:aspect-auto sm:px-3 sm:justify-between bg-foreground/[0.06] hover:bg-foreground/[0.09] whitespace-nowrap">
                    <List size={16} className="sm:hidden" />
                    <Select.Value     className="hidden sm:block" />
                    <Select.Indicator className="hidden sm:flex" />
                  </Select.Trigger>
                  <Select.Popover className="min-w-36">
                    <ListBox>
                      {__page_size_options.map(n => (
                        <ListBox.Item key={n} id={String(n)} textValue={`${n} / page`}>
                          {n} / page <ListBox.ItemIndicator />
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>

              </div>

            </div>

            {/* - table - */}
            {all_users.length === 0 ? (
              <Card.Content className="px-5 py-14 text-center">
                <p className="text-sm text-foreground/20">No users in this project.</p>
              </Card.Content>
            ) : filtered.length === 0 ? (
              <Card.Content className="px-5 py-12 text-center">
                <p className="text-sm text-foreground/20">No users match your search or filter.</p>
              </Card.Content>
            ) : (
              <Card.Content className="p-0">
                <Table>
                  <Table.ScrollContainer>
                    <Table.Content
                    aria-label       ="Users"
                    selectionMode    ="multiple"
                    selectedKeys     ={selected[uuid]  ?? new Set()}
                    sortDescriptor   ={sort_desc[uuid] ?? { column: 'username', direction: 'ascending' }}
                    onSelectionChange={keys => set_selected(prev  => ({ ...prev, [uuid]: keys }))}
                    onSortChange     ={desc => set_sort_desc(prev => ({ ...prev, [uuid]: desc }))}
                  >
                      <Table.Header>
                        <Table.Column className="pr-0 w-8 overflow-visible">
                          <Checkbox slot="selection" aria-label="Select all">
                            <Checkbox.Control className="bg-foreground/[0.07]"><Checkbox.Indicator /></Checkbox.Control>
                          </Checkbox>
                        </Table.Column>
                        <Table.Column id="script_key" isRowHeader allowsSorting className="after:hidden whitespace-nowrap">
                          {({ sortDirection }: { sortDirection?: 'ascending' | 'descending' }) => (
                            <SortableColumnHeader sort_direction={sortDirection}>Script Key</SortableColumnHeader>
                          )}
                        </Table.Column>
                        <Table.Column id="username" allowsSorting className="whitespace-nowrap">
                          {({ sortDirection }: { sortDirection?: 'ascending' | 'descending' }) => (
                            <SortableColumnHeader sort_direction={sortDirection}>Member</SortableColumnHeader>
                          )}
                        </Table.Column>
                        <Table.Column id="status" allowsSorting className="whitespace-nowrap">
                          {({ sortDirection }: { sortDirection?: 'ascending' | 'descending' }) => (
                            <SortableColumnHeader sort_direction={sortDirection}>Status</SortableColumnHeader>
                          )}
                        </Table.Column>
                        <Table.Column id="executions"        allowsSorting className="whitespace-nowrap">
                          {({ sortDirection }: { sortDirection?: 'ascending' | 'descending' }) => (
                            <SortableColumnHeader sort_direction={sortDirection}>Executions</SortableColumnHeader>
                          )}
                        </Table.Column>
                        <Table.Column id="total_hwid_resets" allowsSorting className="whitespace-nowrap">
                          {({ sortDirection }: { sortDirection?: 'ascending' | 'descending' }) => (
                            <SortableColumnHeader sort_direction={sortDirection}>HWID Resets</SortableColumnHeader>
                          )}
                        </Table.Column>
                        <Table.Column id="days_left"         allowsSorting className="whitespace-nowrap">
                          {({ sortDirection }: { sortDirection?: 'ascending' | 'descending' }) => (
                            <SortableColumnHeader sort_direction={sortDirection}>Days Left</SortableColumnHeader>
                          )}
                        </Table.Column>
                        <Table.Column id="note"     className="whitespace-nowrap">Note / Reason</Table.Column>
                        <Table.Column id="actions" >{''}</Table.Column>
                      </Table.Header>
                      <Table.Body>
                        {paged.map(user => (
                          // - per-row memoized component. `profile` is sliced from dc_profiles so only - \\
                          // -  rows whose id was in the latest resolve batch re-render. handlers come    - \\
                          // -  from useCallback above (stable across renders). 200 lines of cell JSX     - \\
                          // -  live in the `UserRow` definition near the top of this file.               - \\
                          <UserRow
                            key                ={user.id}
                            user               ={user}
                            profile            ={dc_profiles[user.discord_id]}
                            on_view            ={handle_view}
                            on_delete_request  ={handle_delete_request}
                            on_copy_script_key ={handle_copy_script_key}
                            on_copy_discord_id ={handle_copy_discord_id}
                            can_manage         ={can_manage_users}
                          />
                        ))}
                      </Table.Body>
                    </Table.Content>
                  </Table.ScrollContainer>

                  {/* - pagination footer - */}
                  {total_pgs > 1 && (
                    <Table.Footer>
                      <Pagination size="sm">
                        <Pagination.Summary>
                          {from} to {to} of {server ? total : filtered.length} results
                        </Pagination.Summary>
                        <Pagination.Content>

                          {/* - prev - */}
                          <Pagination.Item>
                            <Pagination.Previous
                              isDisabled={cur_page === 1}
                              onPress   ={() => change_page(cur_page - 1)}
                            >
                              <Pagination.PreviousIcon />
                              Prev
                            </Pagination.Previous>
                          </Pagination.Item>

                          {/* - page numbers - */}
                          {get_page_list(cur_page, total_pgs).map((p, i) =>
                            p === 'ellipsis' ? (
                              <Pagination.Item key={`ellipsis-${i}`}>
                                <Pagination.Ellipsis />
                              </Pagination.Item>
                            ) : (
                              <Pagination.Item key={p}>
                                <Pagination.Link
                                  isActive={p === cur_page}
                                  onPress ={() => change_page(p)}
                                >
                                  {p}
                                </Pagination.Link>
                              </Pagination.Item>
                            )
                          )}

                          {/* - next - */}
                          <Pagination.Item>
                            <Pagination.Next
                              isDisabled={cur_page === total_pgs}
                              onPress   ={() => change_page(cur_page + 1)}
                            >
                              Next
                              <Pagination.NextIcon />
                            </Pagination.Next>
                          </Pagination.Item>

                        </Pagination.Content>
                      </Pagination>
                    </Table.Footer>
                  )}

                </Table>
              </Card.Content>
            )}
          </Card>
        )
      })}

      {can_manage_users && <ManageUsersModal
        state       ={manage_state}
        project     ={manage_project}
        on_completed={() => {
          // - refresh the affected project's user table after any successful mass mutation. previously   - \\
          // - modal closed silently → users had to refresh / paginate to see imported rows.               - \\
          if (!manage_project) return
          const __uuid  = manage_project.uuid
          const __cur   = get_page(__uuid)
          const __psize = get_page_size(__uuid)
          const __start = (__cur - 1) * __psize + 1
          const __end   = __cur * __psize
          void refetch_project(__uuid, __start, __end)
        }}
      />}

      {can_manage_users && <AddUserModal
        state    ={add_state}
        project  ={add_project}
        on_added ={() => {
          if (!add_project) return
          const __uuid  = add_project.uuid
          const __cur   = get_page(__uuid)
          const __psize = get_page_size(__uuid)
          const __start = (__cur - 1) * __psize + 1
          const __end   = __cur * __psize
          void refetch_project(__uuid, __start, __end)
        }}
      />}

      {/* - delete confirm modal - */}
      <AppModal
        state          ={delete_state}
        title          ="Delete User?"
        size           ="xs"
        icon           ={<TrashBinTrash className="size-5" />}
        icon_class_name="bg-danger/10 text-danger"
        footer         ={
          <>
            <Button slot="close" variant="secondary" isDisabled={delete_loading}>Cancel</Button>
            <Button
              variant   ="danger"
              isDisabled={delete_loading}
              onPress   ={handle_delete_user}
            >
              {delete_loading ? 'Deleting...' : 'Delete'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-foreground/40 leading-relaxed">
          <span className="text-foreground/70 font-medium">"{delete_user?.display_name}"</span>{' '}
          will be permanently removed from this project. This cannot be undone.
        </p>
      </AppModal>

      {/* - user detail modal — owns its own tab/fetch/manage state, opened from row click - */}
      <UserDetailModal
        state    ={view_state}
        user     ={view_user}
        set_user ={set_view_user}
        set_users={set_users}
      />

      {/* - bulk action bar + adaptive input modal (selection-driven) - */}
      {can_manage_users && <BulkActionBar
        count   ={bulk_active_count}
        onAction={handle_bulk_open}
        onClear ={handle_bulk_clear}
      />}
      {can_manage_users && <BulkActionModal
        state       ={bulk_state}
        kind        ={bulk_kind}
        count       ={bulk_uuid ? bulk_selected_ids(bulk_uuid).length : 0}
        online_count={bulk_uuid ? bulk_selected_ids(bulk_uuid).filter(id => users.find(u => u.id === id)?.is_online).length : 0}
        loading     ={bulk_loading}
        on_submit   ={handle_bulk_submit}
      />}

    </div>
  )
}
