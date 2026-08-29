'use client'

// - all layout components — Navbar, Topbar, TrackerSidebar, TrackerMobileTrigger - \\
import { useState, useEffect,
         useCallback, createContext,
         useContext, useMemo, memo, useRef, Suspense } from 'react'
import { createPortal }           from 'react-dom'
import { motion }                 from 'motion/react'
import Link                       from 'next/link'
import { usePathname }            from 'next/navigation'
import { AltArrowDown,   AltArrowLeft,
         SettingsMinimalistic,
         Logout,
         HamburgerMenu }          from '@solar-icons/react'
import { AegisLogo }              from '@/components/icons/aegis_logo'
import { MobileTrigger }          from '@/components/layout/sidebar'
import { DashboardMobileDrawer }  from '@/components/layout/dashboard_mobile_drawer'
import { ExpiredAccountModal }    from '@/components/features/expired_modal'
import { ExpiringSoonModal }     from '@/components/features/expiring_soon_modal'
import { __nav_items }            from '@/lib/nav_items'
import { cn, csrf_fetch }          from '@/lib/utils'
import { DiscordAvatarImage }     from '@/components/discord_avatar'
import { proxy_discord_cdn_url }  from '@/lib/discord_avatar'
import { plan_label }              from '@/lib/plan_limits'
import type { account_plan }       from '@/models'

import { Avatar }                 from '@hui-component/avatar'
import { Button }                 from '@hui-component/button'
import { Chip }                   from '@hui-component/chip'
import { Separator }              from '@hui-component/separator'
import { Popover }                from '@hui-component/popover'
import { Drawer, useOverlayState } from '@hui-component/drawer'

// !!! SHARED DATA !!! \\

const __nav_links = [
  { label: 'Dashboard', href: '/dashboard' },
  { label: 'Pricing',   href: '/pricing'   },
  { label: 'Docs',      href: '/docs'      },
]

/**
 * @description active-state for a topbar nav link. the "Dashboard" link points at /dashboard but
 *   represents the whole authenticated app, so it stays selected on every dashboard route (Projects,
 *   Users, Settings, …) — not just the overview page. reuses __DASHBOARD_DRAWER_PREFIXES (the canonical
 *   dashboard-route set, defined below) so the two never drift. other links keep plain prefix-match.
 * @param {string} link_href  - the nav link's href
 * @param {string} pathname   - current route pathname
 * @returns {boolean}
 */
function is_topbar_link_active(link_href: string, pathname: string): boolean {

  if (link_href === '/dashboard') {
    return __DASHBOARD_DRAWER_PREFIXES.some((__p) => pathname === __p || pathname.startsWith(`${__p}/`))
  }

  return pathname.startsWith(link_href)
}

// - shared spring for the mobile push-drawer (page card + topbar move in lockstep). slightly        - \\
// - over-damped so it glides to rest with no bounce — smooth + premium, not springy.                - \\
const __drawer_spring = { type: 'spring' as const, stiffness: 280, damping: 38, mass: 1 }

// - module-level session cache — prevents refetch and avatar flash on any remount - \\
let __user_cache: session_user | null | undefined = undefined

const __LS_KEY = '__atmc__dc-user'
const __LS_TTL = 10 * 60 * 1000  // - 10 minutes in ms - \\

// - upgrade a session_user whose avatar_url is a LEGACY raw cdn.discordapp.com url (from an old JWT   - \\
// - or a pre-migration localStorage snapshot) to the proxied form, so the topbar/navbar never paint  - \\
// - a direct Discord request. immutable: returns a new object only when the url actually changes.     - \\
function proxy_user_avatar(user: session_user | null): session_user | null {

  if (!user) return null
  const proxied = proxy_discord_cdn_url(user.avatar_url)
  if (proxied === user.avatar_url) return user
  return { ...user, avatar_url: proxied }

}

// - localStorage helpers - \\
function read_user_ls(): session_user | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(__LS_KEY)
    if (!raw) return null
    const { user, expires_at } = JSON.parse(raw) as { user: session_user; expires_at: number }
    if (Date.now() > expires_at) { window.localStorage.removeItem(__LS_KEY); return null }
    return proxy_user_avatar(user)
  } catch { return null }
}

function write_user_ls(user: session_user | null): void {
  if (typeof window === 'undefined') return
  if (!user) { window.localStorage.removeItem(__LS_KEY); return }
  window.localStorage.setItem(__LS_KEY, JSON.stringify({ user, expires_at: Date.now() + __LS_TTL }))
}

// - initialise cache from localStorage on first import (client only) - \\
if (typeof window !== 'undefined' && __user_cache === undefined) {
  const stored = read_user_ls()
  if (stored) __user_cache = stored
}

// !!! SESSION CONTEXT !!! \\

interface session_context_value {
  user     : session_user | null
  sign_out : () => Promise<void>
  // - re-fetch /auth/me and update the cached session user. called after a profile change (e.g. a    - \\
  // - new avatar) so every hero + the topbar repaint with the fresh avatar_url without a reload.      - \\
  refresh_user: () => Promise<void>
  // - true when the account's plan has lapsed (exp_unix in the past). dashboard goes read-only — - \\
  // - the server already rejects writes; this drives the UI (expired modal + button gating).      - \\
  read_only: boolean
}

const SessionContext = createContext<session_context_value>({
  user       : null,
  sign_out   : async () => {},
  refresh_user: async () => {},
  read_only  : false,
})

/**
 * @description read the current session user from the nearest TopbarProvider
 * @returns {session_context_value}
 */
export function useSession(): session_context_value {
  return useContext(SessionContext)
}

// !!! NAVBAR (dashboard) !!! \\

export interface session_user {
  sub       : string
  discord_id: string
  username  : string
  handle    : string | null
  email     : string | null
  avatar    : string | null
  // - migration 109: resolved, ready-to-render avatar url from /auth/me (custom upload → discord →    - \\
  // - default template). render sites read this directly instead of rebuilding a discord cdn url.     - \\
  avatar_url: string | null
  role      : string
  // - account plan-expiry (unix s; 0 = never). drives the client read-only state. - \\
  exp_unix ?: number
}

/**
 * @description resolve plan label for a user based on jwt role. legacy JWTs may carry 'enterprise'
 *   until the user re-signs in (the DAL aliases enterprise→max on read, but old sessions still hold
 *   the original string in their JWT until expiry/refresh) — handle it explicitly here.
 * @param {session_user | null} user
 * @returns {string}
 */
export function get_plan(user: session_user | null): string {
  if (!user)                       return 'Free'
  if (user.role === 'member')      return 'Free'
  const __raw  = user.role === 'enterprise' ? 'max' : user.role
  return plan_label(__raw as account_plan)
}

/**
 * @description resolve chip color from user role / plan
 * @param {session_user | null} user
 * @returns {'default' | 'accent' | 'success' | 'warning' | 'danger'}
 */
function get_plan_chip_color(user: session_user | null): 'default' | 'accent' | 'success' | 'warning' | 'danger' {
  if (!user || user.role === 'member') return 'default'
  switch (user.role) {
    case 'starter'   : return 'accent'
    case 'pro'       : return 'success'
    case 'pro_plus'  : return 'success'
    case 'max'       : return 'warning'
    case 'enterprise': return 'warning'   // - legacy JWT — same visual as max - \\
    default          : return 'default'
  }
}

/**
 * @description fixed floating-pill navbar for dashboard — nav links + discord user
 * @returns {JSX.Element}
 */
export function Navbar() {
  const pathname           = usePathname()
  const { user, sign_out } = useSession()

  // - pre-resolved by /auth/me: custom upload → discord avatar → default template. - \\
  const avatar_url = user?.avatar_url ?? null

  return (
    <header className="fixed top-0 left-0 right-0 z-50 py-3">
      <div className="max-w-6xl mx-auto px-4">
        <nav className="flex items-center h-11 px-3 rounded-2xl border border-white/[0.07] bg-[#0c0c0e]/90 backdrop-blur-xl shadow-[0_4px_32px_rgba(0,0,0,0.5)]">

          {/* - left: logo + brand + chip - */}
          <div className="flex items-center gap-2.5 shrink-0">
            <Link href="/dashboard" className="flex items-center gap-2.5">
              <AegisLogo className="w-4 h-4 text-white" />
              <span className="text-sm font-medium text-white/70" style={{ letterSpacing: '-0.3px' }}>
                Lua Aegis
              </span>
            </Link>
            <Chip color="accent" variant="soft" size="sm">Design Concept</Chip>
          </div>

          {/* - center nav links — desktop only - */}
          <div className="hidden sm:flex items-center gap-0.5">
            {__nav_links.map(link => (
              <Link
                key={link.href}
                href={link.href}
                className={cn(
                  'px-3 py-1.5 rounded-xl text-[13px] font-medium transition-all duration-150',
                  is_topbar_link_active(link.href, pathname)
                    ? 'text-white/85 bg-white/[0.08]'
                    : 'text-white/40 hover:text-white/70 hover:bg-white/[0.04]',
                )}
              >
                {link.label}
              </Link>
            ))}
          </div>

          {/* - right side - */}
          <div className="ml-auto flex items-center gap-2 shrink-0">

            {/* - plan chip - */}
            {user && (
              <Chip color={get_plan_chip_color(user)} variant="soft" size="sm">
                {get_plan(user)}
              </Chip>
            )}

            {/* - user popover - */}
            {user ? (
              <Popover>
                <Popover.Trigger>
                    <button aria-label={`User menu for ${user.username}`} className="flex items-center gap-2 px-1 py-1 rounded-xl hover:bg-white/[0.04] transition-colors">
                    <Avatar size="sm" className="w-6 h-6 text-[10px]">
                      <DiscordAvatarImage src={avatar_url} discord_id={user.discord_id} alt={user.username} />
                      <Avatar.Fallback>{user.username[0]?.toUpperCase() ?? '?'}</Avatar.Fallback>
                    </Avatar>
                    <span className="text-xs text-white/70 font-medium">{user.handle ?? user.username}</span>
                    <AltArrowDown size={14} color="rgba(255,255,255,0.4)" />
                  </button>
                </Popover.Trigger>
                <Popover.Content placement="bottom end" aria-label="User menu">
                  <div className="w-52">
                    <div className="px-3.5 py-2.5 flex items-center gap-2.5">
                      <Avatar size="sm">
                        <DiscordAvatarImage src={avatar_url} discord_id={user.discord_id} alt={user.username} />
                        <Avatar.Fallback>{user.username[0]?.toUpperCase() ?? '?'}</Avatar.Fallback>
                      </Avatar>
                      <div className="min-w-0">
                        <p className="text-[0.7rem] text-foreground/30 leading-none mb-0.5">Welcome back</p>
                        <p className="text-sm text-foreground/80 font-medium truncate">{user.handle ?? user.username}</p>
                      </div>
                    </div>
                    <Separator />
                    <div className="p-1">
                      <Link href="/settings">
                        <Button variant="ghost" size="sm" className="w-full justify-start">
                          <SettingsMinimalistic size={14} color="currentColor" />
                          Settings
                        </Button>
                      </Link>
                      <Button
                        variant  ="ghost"
                        size     ="sm"
                        className="w-full justify-start text-danger"
                        onPress  ={sign_out}
                      >
                        <Logout size={14} color="currentColor" />
                        Sign out
                      </Button>
                    </div>
                  </div>
                </Popover.Content>
              </Popover>
            ) : (
              <Link href="/login">
                <Button variant="ghost" size="sm">Sign in</Button>
              </Link>
            )}

            {/* - mobile trigger - */}
            <MobileTrigger items={__nav_items} />

          </div>
        </nav>
      </div>
    </header>
  )
}

// !!! TOPBAR CONTEXT !!! \\

interface topbar_context_value {
  set_mobile_config: (items: topbar_mobile_item[] | undefined, title: string) => void
  set_mobile_back  : (href: string | undefined) => void
}

const TopbarContext = createContext<topbar_context_value>({
  set_mobile_config: () => {},
  set_mobile_back  : () => {},
})

// !!! TOPBAR PROVIDER PROPS !!! \\

export interface TopbarProviderProps {
  children     : React.ReactNode
  initial_user?: session_user | null
}

/**
 * @description wraps children with a persistent Topbar — place in root layout for zero-remount nav
 * @param {{ children, initial_user }} props
 * @param {session_user | null} initial_user  - server-decoded user passed from root layout (SSR)
 * @returns {JSX.Element}
 */
export function TopbarProvider({
  children,
  initial_user = null,
}: TopbarProviderProps) {
  // - a legacy cookie/JWT can hand SSR a raw cdn.discordapp.com avatar_url — proxy it before it paints. - \\
  const __initial_user = proxy_user_avatar(initial_user)
  // - always start from server value to prevent SSR/client hydration mismatch - \\
  const [user,         set_user]  = useState<session_user | null>(__initial_user ?? null)
  const [mobile_items,    set_items]    = useState<topbar_mobile_item[] | undefined>(undefined)
  const [mobile_title,    set_title]    = useState('Menu')
  const [mobile_back_href, set_back_href] = useState<string | undefined>(undefined)

  // - shared mobile-nav open state: drives the bottom-sheet (non-dashboard) AND the dashboard - \\
  // - push drawer (DashboardShell shifts + scales the page content when it opens).             - \\
  const mobile_nav_state = useOverlayState()

  // - the dashboard page content is a fixed viewport scroll container (see DashboardShell); keep a - \\
  // - ref so we can reset its scrollTop on route change. opening the drawer just slides the card.   - \\
  const dashboard_scroll_ref = useRef<HTMLDivElement>(null)

  // - sync module cache from server prop on first mount - \\
  useEffect(() => {
    if (__initial_user && __user_cache === undefined) {
      __user_cache = __initial_user
      write_user_ls(__initial_user)
    }

    // - suppress harmless next.js 15 navigation abort noise - \\
    const handle_unhandled = (e: PromiseRejectionEvent) => {
      if (e.reason?.name === 'AbortError') e.preventDefault()
    }
    window.addEventListener('unhandledrejection', handle_unhandled)
    return () => window.removeEventListener('unhandledrejection', handle_unhandled)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // - after hydration: paint instantly from SSR/cache, then ALWAYS re-validate against /me. /me      - \\
  // - returns the FRESH plan + expiry from the DB (and self-heals the cookie server-side), so a plan  - \\
  // - that expired after sign-in flips the UI to read-only without a re-login.                        - \\
  useEffect(() => {
    if (!initial_user) {
      const cached = __user_cache !== undefined ? __user_cache : read_user_ls()
      if (cached) { __user_cache = cached; set_user(cached) }
    }
    fetch('/api/v3/auth/me')
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        const u = proxy_user_avatar((data?.data ?? null) as session_user | null)
        if (u) { __user_cache = u; write_user_ls(u); set_user(u) }
      })
      .catch(() => { /* keep the cached/SSR user on a transient error */ })
  }, [])

  const sign_out = useCallback(async () => {
    __user_cache = undefined
    write_user_ls(null)
    // - timeout safety: kalau POST /sign-out hang (CORS preflight stuck, network blip, browser stuck   - \\
    // - processing Clear-Site-Data), redirect ke /login tetap jalan dalam max 2s. server udah kirim    - \\
    // - Set-Cookie header — browser apply itu pas receive headers, bahkan kalau JS ga sempat process    - \\
    // - response body. worst case: user redirected dengan cookie masih ada → middleware loop-guard      - \\
    // - tetep idempotent ke /login. previously: await tanpa timeout → UI freeze tanpa batas waktu        - \\
    // - sampai user manual refresh.                                                                      - \\
    await Promise.race([
      csrf_fetch('/api/v3/auth/sign-out', { method: 'POST' }).catch(() => {}),
      new Promise(resolve => setTimeout(resolve, 2000)),
    ])
    window.location.href = '/login'
  }, [])

  // - re-pull the session from /auth/me and update the module cache + localStorage + state. used after - \\
  // - a profile mutation (avatar change) so the topbar + sidebar heroes repaint immediately.           - \\
  const refresh_user = useCallback(async () => {
    try {
      const r = await fetch('/api/v3/auth/me')
      if (!r.ok) return
      const data = await r.json()
      const u = proxy_user_avatar((data?.data ?? null) as session_user | null)
      if (u) { __user_cache = u; write_user_ls(u); set_user(u) }
    } catch { /* keep the current user on a transient error */ }
  }, [])

  const set_mobile_config = useCallback((
    items: topbar_mobile_item[] | undefined,
    title = 'Menu',
  ) => {
    set_items(items)
    set_title(title)
  }, [])

  const set_mobile_back = useCallback((href: string | undefined) => {
    set_back_href(href)
  }, [])

  // - read-only when the plan-expiry timestamp is in the past (0 = never expires). recomputed when - \\
  // - `user` changes; the exact-second boundary doesn't need a ticker (server is the real gate).   - \\
  const read_only = useMemo(() => {
    const __exp = user?.exp_unix ?? 0
    return __exp > 0 && Math.floor(Date.now() / 1000) > __exp
  }, [user])

  // - expiring-soon: show warning modal 3 days before expiry (while account still works). - \\
  const __days_left = useMemo(() => {
    const __exp = user?.exp_unix ?? 0
    if (__exp <= 0) return -1
    return Math.floor((__exp - Date.now() / 1000) / 86400)
  }, [user])
  const __pathname    = usePathname()
  const __on_dashboard = __pathname === '/dashboard'
  const expiring_soon  = __days_left >= 0 && __days_left <= 3 && !read_only && __on_dashboard

  const session_value = useMemo(
    () => ({ user, sign_out, refresh_user, read_only }),
    [user, sign_out, refresh_user, read_only],
  )

  return (
    <SessionContext.Provider value={session_value}>
      <TopbarContext.Provider value={{ set_mobile_config, set_mobile_back }}>
        <Topbar nav_state={mobile_nav_state} on_open={mobile_nav_state.open} mobile_items={mobile_items} mobile_title={mobile_title} mobile_back_href={mobile_back_href} />
        <DashboardShell nav_state={mobile_nav_state} scroll_ref={dashboard_scroll_ref} user={user} sign_out={sign_out}>
          {children}
        </DashboardShell>
        <ExpiredAccountModal read_only={read_only} />
        <ExpiringSoonModal days_left={__days_left} visible={expiring_soon} />
      </TopbarContext.Provider>
    </SessionContext.Provider>
  )
}

// !!! DASHBOARD SHELL (mobile push drawer) !!! \\

/**
 * @description wraps page content; on dashboard mobile routes it slides + scales + rounds the
 *   content to the right when the nav drawer opens (iOS-style reveal), exposing DashboardMobileDrawer
 *   behind it. no transform on desktop / non-dashboard routes, so fixed/sticky layouts stay intact.
 * @param {{ nav_state, user, sign_out, children }} props
 * @returns {JSX.Element}
 */
function DashboardShell({
  nav_state,
  scroll_ref,
  user,
  sign_out,
  children,
}: {
  nav_state : ReturnType<typeof useOverlayState>
  scroll_ref: React.RefObject<HTMLDivElement | null>
  user      : session_user | null
  sign_out  : () => Promise<void>
  children  : React.ReactNode
}) {

  const pathname     = usePathname()
  const is_dashboard = __DASHBOARD_DRAWER_PREFIXES.some((__p) => pathname === __p || pathname.startsWith(`${__p}/`))
  const open         = is_dashboard && nav_state.isOpen

  // - on dashboard routes the shell is a fixed, viewport-sized scroll container (not the body).     - \\
  // - that's what makes the push-drawer clean: the card is clipped to the VIEWPORT, so its rounded   - \\
  // - corners always show (even mid-scroll), the scale origin is the true viewport center (no         - \\
  // - vertical drift), and only `transform` toggles open/closed — position never changes, so the      - \\
  // - open + close animations both ease smoothly. cost: window scroll-reset on nav doesn't reach the  - \\
  // - inner scroller, so reset it ourselves on each dashboard route change.                           - \\
  useEffect(() => {
    if (is_dashboard && scroll_ref.current) scroll_ref.current.scrollTop = 0
  }, [pathname, is_dashboard, scroll_ref])

  // - if the viewport grows to desktop while open, close so the transform never sticks on a - \\
  // - layout that has no hamburger to reopen it.                                              - \\
  useEffect(() => {
    if (!open) return
    const on_resize = () => { if (window.innerWidth >= 640) nav_state.close() }
    window.addEventListener('resize', on_resize)
    return () => window.removeEventListener('resize', on_resize)
  }, [open, nav_state])

  // - non-dashboard routes get a plain wrapper — NO motion. framer would write transform:translateX(0%) - \\
  // - + filter:brightness(1) even at rest values, and a non-`none` transform/filter makes this element  - \\
  // - the containing block for fixed-position descendants — which silently breaks `position: fixed`     - \\
  // - layouts inside (e.g. the marketing navbar). a plain div keeps fixed/sticky relative to the         - \\
  // - viewport. the push-drawer transform only matters on dashboard routes, so it stays scoped there.    - \\
  // - ad-reward landing owns its own light/dark surface (it has an on-page theme toggle), so it must - \\
  // - NOT be force-darkened — render a neutral wrapper so it follows the <html> .light/.dark class.   - \\
  // - the static /ad-reward/terms + /privacy legal pages aren't themed, so they keep the dark wrapper. - \\
  if (pathname.startsWith('/ad-reward/') && !pathname.startsWith('/ad-reward/terms') && !pathname.startsWith('/ad-reward/privacy')) {
    return <div className="relative min-h-screen">{children}</div>
  }

  if (!is_dashboard) {
    // - non-dashboard routes (marketing + auth) stay dark regardless of the user's dashboard theme: - \\
    // - force `.dark` here so HeroUI tokens resolve dark even when <html> is .light. - \\
    return <div className="dark relative min-h-screen bg-[#0c0c0e]">{children}</div>
  }

  return (
    <>
      {/* - DashboardMobileDrawer -> useResolvedNav -> useProjectSubNav reads useSearchParams; wrap in   - \\
          - Suspense so Next 16 prerender doesn't bail the whole tree under TopbarProvider.               - */}
      <Suspense fallback={null}>
        <DashboardMobileDrawer user={user} sign_out={sign_out} open={open} on_close={nav_state.close} />
      </Suspense>

      {/* - the page content card. on dashboard it's a fixed viewport scroller; opening just adds a  - */}
      {/* - transform (translate right + scale) so it peeks as a rounded card. inner wrapper goes     - */}
      {/* - inert while open → tapping the card closes the drawer.                                    - */}
      <motion.div
        ref      ={scroll_ref}
        onClick  ={open ? () => nav_state.close() : undefined}
        className={cn(
          'bg-background',
          open
            ? 'fixed inset-0 z-40 overflow-hidden cursor-pointer'
            : 'fixed inset-0 z-40 overflow-y-auto',
        )}
        // - motion spring drives the open/close: the full-viewport page slides right (x 65%) and    - \\
        // - scales down (0.9) about its center, so it shrinks into a rounded card floating center-   - \\
        // - right with an even gap top + bottom. scroll locks (overflow-hidden) so it CLIPS clean.   - \\
        // - all corners round now (it floats free of every edge). the scrim below dims it while      - \\
        // - open. x:0 / scale:1 = no visual shift when closed.                                        - \\
        animate={{
          x                      : open ? '65%' : '0%',
          scale                  : open ? 0.9  : 1,
          borderTopLeftRadius    : open ? 28 : 0,
          borderBottomLeftRadius : open ? 28 : 0,
          borderTopRightRadius   : open ? 28 : 0,
          borderBottomRightRadius: open ? 28 : 0,
        }}
        transition={__drawer_spring}
        // - while open the card clips with overflow-hidden; at the scroll extremes the content butts the - \\
        // - rounded edge and shadows slice hard. a vertical fade mask softens the top/bottom edges so    - \\
        // - content fades out instead of cutting. only applied open (mask is costly + pointless closed). - \\
        style={open ? {
          WebkitMaskImage: 'linear-gradient(to bottom, transparent 0, #000 32px, #000 calc(100% - 32px), transparent 100%)',
          maskImage      : 'linear-gradient(to bottom, transparent 0, #000 32px, #000 calc(100% - 32px), transparent 100%)',
        } : undefined}
      >
        <div className={cn(open && 'pointer-events-none select-none')}>
          {children}
        </div>

        {/* - scrim — dims the exposed page card while the drawer is open so it reads as inactive/pushed - */}
        {/* - back. fades in lockstep with the slide; pointer-events-none lets taps fall through to the   - */}
        {/* - card's close handler. clipped to the card's rounded corners by the parent overflow-hidden.   - */}
        <motion.div
          aria-hidden="true"
          initial    ={false}
          animate    ={{ opacity: open ? 1 : 0 }}
          transition ={__drawer_spring}
          className  ="pointer-events-none absolute inset-0 z-10 bg-black/45"
        />
      </motion.div>
    </>
  )

}

/**
 * @description hook for pages to configure the persistent Topbar mobile drawer items
 * @param {topbar_mobile_item[] | undefined} items  - mobile drawer items
 * @param {string}                           title  - drawer heading
 * @param {readonly unknown[]}               deps   - when to re-sync (e.g. [tab])
 * @returns {void}
 */
export function useTopbarConfig(
  items    : topbar_mobile_item[] | undefined,
  title    = 'Menu',
  deps     : readonly unknown[] = [],
  back_href?: string,
) {
  const { set_mobile_config, set_mobile_back } = useContext(TopbarContext)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    // - skip override if no items — lets deeper components (project pages) own the config - \\
    if (items !== undefined) set_mobile_config(items, title)
    set_mobile_back(back_href)
    return () => { set_mobile_config(undefined, 'Menu'); set_mobile_back(undefined) }
  }, deps)
}

// !!! TOPBAR MOBILE ITEM TYPE !!! \\

export interface topbar_mobile_item {
  id       : string
  label    : string
  icon     : React.ReactNode
  is_active: boolean
  on_click : () => void
}

// !!! USER SECTION (memoized — never re-renders on pathname change) !!! \\

/**
 * @description avatar + plan chip + user popover — memo-ized so pathname changes don't trigger a re-render
 * @param {{ user, sign_out }} props
 * @returns {JSX.Element | null}
 */
// - plain img avatar — no internal loading state, browser cache makes it flash-free - \\
function AvatarImg({
  avatar_url,
  username,
  size = 24,
}: {
  avatar_url: string | null
  username  : string
  size     ?: number
}) {
  return (
    <div
      className="relative rounded-full bg-foreground/10 overflow-hidden flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      <span className="text-foreground/50 select-none pointer-events-none" style={{ fontSize: size * 0.42 }}>
        {username[0]?.toUpperCase() ?? '?'}
      </span>
      {avatar_url && (
        <img
          src          ={avatar_url}
          alt          ={username}
          width        ={size}
          height       ={size}
          fetchPriority="high"
          decoding     ="async"
          className    ="absolute inset-0 w-full h-full object-cover"
        />
      )}
    </div>
  )
}

const UserSection = memo(function UserSection({
  user,
  sign_out,
}: {
  user    : session_user | null
  sign_out: () => Promise<void>
}) {

  // - pre-resolved by /auth/me: custom upload → discord avatar → default template. - \\
  const avatar_url = user?.avatar_url ?? null

  if (!user) {
    return (
      <Link href="/login" className="hidden sm:block">
        <button className="px-4 py-1.5 rounded-full text-[13px] font-semibold bg-foreground text-background hover:bg-foreground/90 active:bg-foreground/80 transition-colors">
          Sign in
        </button>
      </Link>
    )
  }

  return (
    <>
      {/* - plan chip — shown on mobile + desktop (matches the marketing navbar) - */}
      <span className="flex">
        <Chip color={get_plan_chip_color(user)} variant="soft" size="sm">
          {get_plan(user)}
        </Chip>
      </span>

      {/* - user popover - */}
      <Popover>
        <Popover.Trigger>
          <button aria-label={`User menu for ${user.username}`} className="flex items-center gap-2 px-1.5 py-1 rounded-full text-foreground/70 hover:bg-foreground/[0.05] transition-colors">
            <AvatarImg avatar_url={avatar_url} username={user.username} size={24} />
            <span className="text-xs font-medium pr-1 truncate max-w-[8rem]">{user.handle ?? user.username}</span>
            <AltArrowDown size={14} color="currentColor" className="opacity-60" />
          </button>
        </Popover.Trigger>
        <Popover.Content placement="bottom end" aria-label="User menu">
          <div className="w-52">
            <div className="px-3.5 py-2.5 flex items-center gap-2.5">
              <AvatarImg avatar_url={avatar_url} username={user.username} size={32} />
              <div className="min-w-0">
                <p className="text-[0.7rem] text-foreground/30 leading-none mb-0.5">Welcome back</p>
                <p className="text-sm text-foreground/80 font-medium truncate">{user.handle ?? user.username}</p>
              </div>
            </div>
            <Separator />
            <div className="p-1">
              <Link href="/settings">
                <Button variant="ghost" size="sm" className="w-full justify-start">
                  <SettingsMinimalistic size={14} color="currentColor" />
                  Settings
                </Button>
              </Link>
              <Button
                variant  ="ghost"
                size     ="sm"
                className="w-full justify-start text-danger"
                onPress  ={sign_out}
              >
                <Logout size={14} color="currentColor" />
                Sign out
              </Button>
            </div>
          </div>
        </Popover.Content>
      </Popover>
    </>
  )

})

// !!! TOPBAR (public / auth pages) !!! \\

/**
 * @description reusable full-pill topbar — shows user avatar when logged in, sign in otherwise
 * @param {{ mobile_items, mobile_title }} props
 * @returns {JSX.Element}
 */
// - internal dev-only routes (route group `(development)`) suppress the global topbar - \\
// - each entry is matched as a prefix so nested dev routes inherit the suppression - \\
// - routes that ship their own header. the global marketing topbar bails on these so it doesn't  - \\
// - double-render. /ad-reward has its own visitor-facing brand+discord pill defined inside        - \\
// - landing.client.tsx; /rewards-flow is the internal dev diagram route. '/' (marketing landing)  - \\
// - now ships its own <MarketingNavbar /> — and since the match is `=== p || startsWith(p + '/')`, - \\
// - listing '/' bails ONLY on the exact root, not on every route. /terms, /privacy-policy, /cookies - \\
// - live in the (marketing) group and inherit MarketingNavbar too, so they bail here as well.        - \\
// - /login, /reset-password, /onboarding are full-screen auth surfaces that own their whole viewport - \\
// - (the ad-reward split + the secure/reset flows) — the dashboard topbar must not overlay them.       - \\
const __DEV_TOPBAR_HIDDEN_PREFIXES = ['/', '/rewards-flow', '/ad-reward', '/terms', '/privacy-policy', '/cookies', '/docs', '/pricing', '/buy', '/login', '/reset-password', '/verify-email', '/verified', '/onboarding', '/collaboration', '/store', '/invite', '/contact', '/checkout']

// - dashboard routes get the left full-height mobile drawer (DashboardMobileDrawer); everything    - \\
// - else keeps the bottom-sheet. /project is intentionally excluded — those pages own their mobile - \\
// - config + nav, so they stay on the bottom-sheet path.                                            - \\
const __DASHBOARD_DRAWER_PREFIXES = ['/dashboard', '/scripts', '/users', '/rewards', '/keys', '/analytics', '/settings', '/integrations', '/project', '/sync', '/marketplace']

export function Topbar({
  nav_state,
  on_open,
  mobile_items,
  mobile_title   = 'Menu',
  mobile_back_href,
}: {
  nav_state        : ReturnType<typeof useOverlayState>
  on_open         ?: () => void
  mobile_items    ?: topbar_mobile_item[]
  mobile_title    ?: string
  mobile_back_href?: string
}) {
  const pathname           = usePathname()
  const mobile_nav_state   = nav_state
  const { user, sign_out } = useSession()

  // - bail before any nav chrome renders on internal dev routes — they ship their own header - \\
  if (__DEV_TOPBAR_HIDDEN_PREFIXES.some((__p) => pathname === __p || pathname.startsWith(`${__p}/`))) {
    return null
  }

  // - dashboard routes use the push drawer (DashboardShell shifts the page content); the header  - \\
  // - hides while it's open so the floating pill doesn't sit on top of the scaled content card.  - \\
  const is_dashboard_drawer = __DASHBOARD_DRAWER_PREFIXES.some((__p) => pathname === __p || pathname.startsWith(`${__p}/`))
  const push_open           = is_dashboard_drawer && mobile_nav_state.isOpen

  // - glassmorph variant for the marketing landing — translucent + backdrop-blur so the emerald   - \\
  // - hero glow shows through. dashboard routes use the same glass at a higher surface opacity, so - \\
  // - content scrolling underneath stays readable through the pill without hiding it entirely.     - \\
  // - saturate-150 nudges the tint underneath toward more vibrant.                                  - \\
  const __is_landing  = pathname === '/'
  const __nav_surface = __is_landing
    ? 'border border-white/[0.08] bg-white/[0.04] backdrop-blur-xl backdrop-saturate-150 shadow-[0_8px_32px_rgba(0,0,0,0.45)]'
    : 'border border-foreground/[0.09] bg-surface/70 backdrop-blur-xl backdrop-saturate-150 shadow-[var(--topbar-shadow)]'

  return (
    <motion.header
      // - scale about the viewport centre (50vh from the topbar's own top), matching the page card's - \\
      // - centre-origin, so the topbar + card scale as ONE unit and the pill stays pinned to the      - \\
      // - card's top edge while the drawer is open. harmless when not scaling (identity at rest).      - \\
      style={{ transformOrigin: '50% 50vh' }}
      className={cn(
        'fixed top-0 left-0 right-0 z-50 py-4',
        // - marketing + auth topbar stays dark even when the dashboard theme is light (sibling of - \\
        // - the force-dark DashboardShell branch, so it needs its own .dark on non-dashboard routes). - \\
        !is_dashboard_drawer && 'dark',
        // - while the push drawer is open the topbar doesn't hide — it rides along with the page    - \\
        // - card (same spring x + scale + origin) so it stays pinned to the top of the scaled card. - \\
        // - made inert so a tap anywhere (incl. the topbar) closes the drawer; the scrim below dims - \\
        // - the pill in lockstep with the card.                                                      - \\
        push_open && 'pointer-events-none',
      )}
      animate={{
        x    : push_open ? '65%' : '0%',
        scale: push_open ? 0.9  : 1,
      }}
      transition={__drawer_spring}
    >
      <div className="max-w-6xl mx-auto px-4">
        <nav className={cn('relative flex items-center h-12 px-3 rounded-full', __nav_surface)}>
          {/* - scrim — dims the topbar pill in lockstep with the page card while the drawer is open - */}
          <motion.div
            aria-hidden="true"
            initial    ={false}
            animate    ={{ opacity: push_open ? 1 : 0 }}
            transition ={__drawer_spring}
            className  ="pointer-events-none absolute inset-0 z-10 rounded-full bg-black/45"
          />

          {/* - dashboard: open-drawer button sits left of the brand (drawer pushes from the left) - */}
          {is_dashboard_drawer && (
            <Button
              isIconOnly
              aria-label="Open navigation menu"
              variant  ="ghost"
              size     ="sm"
              className="sm:hidden mr-1"
              onPress  ={on_open ?? mobile_nav_state.open}
            >
              <HamburgerMenu size={16} color="currentColor" />
            </Button>
          )}

          {/* - left: logo + brand - */}
          <Link href="/" className="flex items-center gap-2.5 pl-1 shrink-0">
            <AegisLogo className="w-4 h-4 text-foreground" />
            <span className="text-sm text-foreground/80" style={{ letterSpacing: '-0.1px', fontWeight: 600 }}>
              Lua Aegis
            </span>
          </Link>

          {/* - mobile back link — shown when a page sets back_href - */}
          {mobile_back_href && (
            <Link
              href={mobile_back_href}
              className="sm:hidden ml-3 flex items-center gap-1 text-[12px] text-foreground/35 hover:text-foreground/65 transition-colors"
            >
              <AltArrowLeft size={12} color="currentColor" />
              Dashboard
            </Link>
          )}

          {/* - separator — desktop only - */}
          <div className="mx-3.5 w-px h-4 hidden sm:block bg-foreground/[0.15] shrink-0" />

          {/* - nav links — desktop only - */}
          <div className="hidden sm:flex items-center gap-0.5">
            {__nav_links.map(link => (
              <Link
                key={link.href}
                href={link.href}
                className={cn(
                  'px-3.5 py-1.5 rounded-full text-[13px] font-medium transition-all duration-150',
                  is_topbar_link_active(link.href, pathname)
                    ? 'text-foreground/90 bg-foreground/[0.1]'
                    : 'text-foreground/45 hover:text-foreground/75 hover:bg-foreground/[0.05]',
                )}
              >
                {link.label}
              </Link>
            ))}
          </div>

          {/* - right: user section (memoized) + non-dashboard open-drawer button (far right) - */}
          <div className="ml-auto flex items-center gap-2 shrink-0">

            <UserSection user={user} sign_out={sign_out} />

            {/* - non-dashboard: open-drawer button sits at the far right - */}
            {!is_dashboard_drawer && (
              <Button
                isIconOnly
                aria-label="Open navigation menu"
                variant  ="ghost"
                size     ="sm"
                className="sm:hidden"
                onPress  ={mobile_nav_state.open}
              >
                <HamburgerMenu size={16} color="currentColor" />
              </Button>
            )}

          </div>
        </nav>
      </div>

      {/* - bottom-sheet mobile drawer — non-dashboard routes only. dashboard uses the push - */}
      {/* - drawer rendered by DashboardShell (page content shifts + scales to reveal it).   - */}
      {!is_dashboard_drawer && (
      <Drawer state={mobile_nav_state}>
        <Drawer.Backdrop>
          <Drawer.Content placement="bottom">
            <Drawer.Dialog>
              <Drawer.CloseTrigger aria-label="Close" />
              <Drawer.Handle />
              <Drawer.Header>
                <Drawer.Heading>{mobile_title}</Drawer.Heading>
              </Drawer.Header>
              <Drawer.Body>
                <div className="flex flex-col gap-0.5 pb-2">

                  {/* - custom sidebar items or default nav links - */}
                  {mobile_items ? (
                    mobile_items.map(item => (
                      <button
                        key      ={item.id}
                        onClick  ={() => { item.on_click(); mobile_nav_state.close() }}
                        className={cn(
                          'flex items-center gap-3 w-full px-3 py-2.5 rounded-xl text-[14px] transition-colors text-left',
                          item.is_active
                            ? 'bg-white/[0.07] text-foreground/85'
                            : 'text-foreground/45 hover:bg-white/[0.04] hover:text-foreground/70',
                        )}
                      >
                        {item.icon}
                        <span>{item.label}</span>
                        {item.is_active && <span className="ml-auto w-1.5 h-1.5 rounded-full bg-success shrink-0" />}
                      </button>
                    ))
                  ) : (
                    <>
                      <p className="px-3 pb-1 pt-2 text-[11px] font-medium text-foreground/20 tracking-wide uppercase">Navigation</p>
                      {__nav_links.map(link => (
                        <Link
                          key={link.href}
                          href={link.href}
                          onClick={mobile_nav_state.close}
                          className={cn(
                            'flex items-center gap-3 w-full px-3 py-2.5 rounded-xl text-[14px] transition-colors',
                            is_topbar_link_active(link.href, pathname)
                              ? 'bg-white/[0.07] text-foreground/85'
                              : 'text-foreground/45 hover:bg-white/[0.04] hover:text-foreground/70',
                          )}
                        >
                          {link.label}
                        </Link>
                      ))}
                    </>
                  )}

                </div>
              </Drawer.Body>
            </Drawer.Dialog>
          </Drawer.Content>
        </Drawer.Backdrop>
      </Drawer>
      )}
    </motion.header>
  )
}

// !!! TRACKER SIDEBAR !!! \\

export interface tracker_nav_item<T extends string = string> {
  id            : T
  label         : string
  icon          : (active: boolean) => React.ReactNode
  section_title?: string
}

interface tracker_sidebar_props<T extends string = string> {
  items    : tracker_nav_item<T>[]
  active   : T
  on_change: (id: T) => void
}

/**
 * @description sticky desktop sidebar nav — hidden on mobile, tab-based (not route-based)
 * @param {{ items, active, on_change }} props
 * @returns {JSX.Element}
 */
export function TrackerSidebar<T extends string = string>({
  items,
  active,
  on_change,
}: tracker_sidebar_props<T>) {
  return (
    <aside className="hidden sm:block w-52 shrink-0 sticky top-24">
      <nav className="space-y-0.5">
        {items.map((item, idx) => {
          const is_active = item.id === active
          return (
            <div key={item.id}>
              {item.section_title && (
                <div className={cn('px-3 pb-1', idx > 0 ? 'pt-5' : 'pt-0')}>
                  <span className="text-[10px] font-medium text-foreground/20 tracking-wide">
                    {item.section_title}
                  </span>
                </div>
              )}
              <button
                onClick   ={() => on_change(item.id)}
                className ={cn(
                  'w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm transition-all duration-150',
                  is_active
                    ? 'bg-foreground/[0.08] text-foreground'
                    : 'text-foreground/40 hover:bg-foreground/[0.04] hover:text-foreground/70',
                )}
              >
                <div className="flex items-center gap-2.5">
                  {item.icon(is_active)}
                  <span className="font-normal leading-none">{item.label}</span>
                </div>
                {is_active && (
                  <div className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                )}
              </button>
            </div>
          )
        })}
      </nav>
    </aside>
  )
}

/**
 * @description mobile bottom sheet trigger — button in topbar, sheet slides up from bottom
 * @param {{ items, active, on_change }} props
 * @returns {JSX.Element}
 */
export function TrackerMobileTrigger<T extends string = string>({
  items,
  active,
  on_change,
}: tracker_sidebar_props<T>) {
  const [open,    set_open]    = useState(false)
  const [mounted, set_mounted] = useState(false)

  // - portal mount guard - \\
  useEffect(() => { set_mounted(true) }, [])

  // - lock body scroll when open - \\
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [open])

  const sheet = (
    <>
      <div
        className={cn(
          'fixed inset-0 z-40 bg-black/60 transition-opacity duration-200',
          open ? 'opacity-100' : 'opacity-0 pointer-events-none',
        )}
        onClick={() => set_open(false)}
      />
      <div
        className={cn(
          'fixed bottom-0 left-0 right-0 z-50 transition-transform duration-300 ease-out flex flex-col max-h-[78svh]',
          open ? 'translate-y-0' : 'translate-y-full',
        )}
      >
        <div className="flex justify-center pb-2 pt-3 rounded-t-3xl border-t border-x border-foreground/[0.08] bg-surface shrink-0">
          <div className="w-10 h-1 rounded-full bg-foreground/20" />
        </div>
        <div className="border-x border-foreground/[0.08] bg-surface px-4 pt-2 pb-10 space-y-1 overflow-y-auto">
          {items.map((item, idx) => {
            const is_active = item.id === active
            return (
              <div key={item.id}>
                {item.section_title && (
                  <div className={cn('px-4 pb-1', idx > 0 ? 'pt-4' : 'pt-0')}>
                    <span className="text-[11px] font-medium text-foreground/20 tracking-wide">
                      {item.section_title}
                    </span>
                  </div>
                )}
                <button
                  onClick   ={() => { on_change(item.id); set_open(false) }}
                  className ={cn(
                    'w-full flex items-center gap-4 px-4 py-4 rounded-2xl text-base transition-colors',
                    is_active
                      ? 'bg-foreground/[0.07] text-foreground'
                      : 'text-foreground/40 hover:bg-foreground/[0.04] hover:text-foreground/70',
                  )}
                >
                  {item.icon(is_active)}
                  <span className="font-normal">{item.label}</span>
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </>
  )

  return (
    <div className="sm:hidden ml-auto">
      <button
        onClick   ={() => set_open(v => !v)}
        className ="w-8 h-8 flex items-center justify-center rounded-xl hover:bg-foreground/[0.05] transition-colors"
        aria-label="Toggle navigation"
      >
        {open ? (
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className="text-foreground/50">
            <path d="M2 2L12 12M12 2L2 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/>
          </svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className="text-foreground/50">
            <path d="M2 3.5h10M2 7h10M2 10.5h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/>
          </svg>
        )}
      </button>
      {mounted && createPortal(sheet, document.body)}
    </div>
  )
}
