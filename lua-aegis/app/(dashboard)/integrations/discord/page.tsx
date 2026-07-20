'use client'

// - lua-aegis discord bot integration page — lists guilds where lua-aegis-user-bot is bound to this user. - \\
// - detection is OAuth-based (scope=guilds): intersects user's Discord guilds with the bot's, auto-binds   - \\
// - unbound shared servers to the calling account. user who hasn't granted `guilds` scope yet sees a       - \\
// - "Sign in again" banner — sign-in flow has been extended (v3.auth_by_discord) but existing sessions     - \\
// - need re-auth to pick up the new scope.                                                                   - \\
import { useState, useEffect, useCallback } from 'react'
import Image                                from 'next/image'
import { useRouter }                        from 'next/navigation'
import { Refresh,
         DangerCircle,
         Lock,
         LinkCircle,
         AltArrowRight }              from '@solar-icons/react'
import { DiscordLogo }                 from '@/components/icons/discord_logo'
import { cn, api_url }                 from '@/lib/utils'
import { Button }                      from '@hui-component/button'
import { Card }                        from '@hui-component/card'
import { Skeleton }                    from '@hui-component/skeleton'
import { toast }                       from '@hui-component/toast'
import { useWorkspace }                from '@/components/layout/workspace_provider'

// !!! TYPES !!! \\

type fetch_state = 'loading' | 'loaded' | 'error'

interface guild_entry {
  guild_id      : string
  guild_name    : string
  guild_icon_url: string | null
  status        : 'bound' | 'conflict' | 'unbound'
  project_uuid  : string | null
  panel_set     : boolean
  connected_at  : string | null
}

interface bots_response_data {
  bot_application_id: string | null
  guilds            : guild_entry[]
  regrant_required  : boolean
}

// !!! CONSTANTS !!! \\

// - permissions integer for the bot install: manage_guild + send_messages + manage_messages + - \\
// - read_message_history + embed_links. covers /login + /set_panel + panel embed posting.       - \\
const __bot_permissions = 311328

// - stable gradient fallback for guilds without an icon — derived from guild_id digits - \\
const __gradient_palette = [
  ['#4ade80', '#22c55e'],
  ['#60a5fa', '#3b82f6'],
  ['#f472b6', '#ec4899'],
  ['#fbbf24', '#f59e0b'],
  ['#a78bfa', '#8b5cf6'],
  ['#34d399', '#10b981'],
]

function __guild_gradient(guild_id: string): string {
  let __h = 0
  for (let i = 0; i < guild_id.length; i++) __h = (__h * 31 + guild_id.charCodeAt(i)) >>> 0
  const [c1, c2] = __gradient_palette[__h % __gradient_palette.length]
  return `linear-gradient(135deg, ${c1}, ${c2})`
}

function build_invite_url(client_id: string): string {
  const params = new URLSearchParams({
    client_id,
    scope           : 'bot applications.commands',
    permissions     : String(__bot_permissions),
    // - force guild install (0=GUILD_INSTALL, 1=USER_INSTALL). without this, Discord defaults to - \\
    // - USER install when the app has user install enabled in Dev Portal — which adds the app to - \\
    // - the calling user's account instead of a server. lua-aegis is a server bot, not a user app. - \\
    integration_type: '0',
  })
  return `https://discord.com/oauth2/authorize?${params.toString()}`
}

// !!! SUBCOMPONENT — Connect Server Card !!! \\

/**
 * @description horizontal "Connect a Discord server" card with an "Add to Discord" CTA.
 *   variant='hero' for the empty-state hero, 'inline' for end-of-list "Add another server".
 * @param {{ bot_app_id: string | null; variant?: 'hero' | 'inline' }} props
 * @returns {JSX.Element}
 */
function ConnectServerCard({
  bot_app_id,
  can_manage,
  variant = 'hero',
}: {
  bot_app_id : string | null
  can_manage : boolean
  variant?   : 'hero' | 'inline'
}) {

  const disabled = bot_app_id == null || !can_manage

  const handle_click = () => {
    if (disabled || bot_app_id == null) return
    window.open(build_invite_url(bot_app_id), '_blank', 'noopener,noreferrer')
  }

  return (
    <Card className={variant === 'hero' ? 'p-6' : 'p-5'}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex-1 min-w-[260px] space-y-1.5">
          <p className={cn('font-medium text-foreground', variant === 'hero' ? 'text-[15px]' : 'text-[14px]')}>
            {variant === 'hero' ? 'Connect a Discord server' : 'Add another server'}
          </p>
          <p className="text-[13px] text-foreground/45 max-w-xl leading-relaxed">
            Pick a server in Discord and authorize the bot. We'll find it and link it here automatically.
          </p>
        </div>
        <button
          type     ="button"
          onClick  ={handle_click}
          disabled ={disabled}
          aria-label="Add Lua Aegis bot to Discord"
          className={cn(
            'shrink-0 inline-flex items-center gap-2 rounded-full font-medium text-white',
            'bg-[#5865F2] hover:bg-[#4752c4] active:bg-[#3c45a5]',
            'transition-colors duration-150',
            'px-5 py-2.5 text-[14px]',
            'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5865F2]/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
            disabled && 'opacity-50 cursor-not-allowed hover:bg-[#5865F2]',
          )}
        >
          <DiscordLogo size={18} />
          {can_manage ? 'Add to Discord' : 'View only'}
        </button>
      </div>
    </Card>
  )
}

// !!! MAIN COMPONENT !!! \\

/**
 * @description discord bot integration page — fetch bot guild bindings from the API on mount,
 *   surface either an "Add to Discord" CTA (empty) or the list of connected servers + an
 *   "Add another" affordance below.
 * @returns {JSX.Element}
 */
export default function DiscordBotPage() {

  const router                          = useRouter()
  const { can }                         = useWorkspace()
  const [state, set_state]              = useState<fetch_state>('loading')
  const [guilds, set_guilds]            = useState<guild_entry[]>([])
  const [error, set_error]              = useState<string | null>(null)
  const [bot_app_id, set_bot_app]       = useState<string | null>(null)
  const [regrant_required, set_regrant] = useState<boolean>(false)

  const has_guilds = guilds.length > 0
  const can_manage = can('integrations_manage')

  const fetch_bots = useCallback(async (force_fresh = false) => {

    set_state('loading')
    set_error(null)

    try {
      const __url = force_fresh
        ? '/api/v3/integrations/discord/bots?rescan=1'
        : '/api/v3/integrations/discord/bots'
      const res = await fetch(__url, {
        method     : 'GET',
        // - include keeps the session cookie when the interceptor targets the API subdomain. - \\
        // - same-origin would strip it during the cross-origin rewrite and produce a 401. - \\
        credentials: 'include',
        cache      : 'no-store',
      })
      const json = await res.json() as { success: boolean; data?: bots_response_data; error?: string }

      if (!res.ok || !json.success || !json.data) {
        const msg = json.error || `Request failed (${res.status})`
        throw new Error(msg)
      }

      set_guilds(json.data.guilds)
      set_bot_app(json.data.bot_application_id)
      set_regrant(json.data.regrant_required)
      set_state('loaded')

    } catch (e) {
      set_error((e as Error).message)
      set_state('error')
    }

  }, [])

  // - auto-fetch on mount - \\
  useEffect(() => {
    fetch_bots()
  }, [fetch_bots])

  // - surface the connect round-trip outcome (?connected=discord / ?connect_error=<code>) set by the - \\
  // - by-discord callback, then strip the params so a refresh doesn't re-toast.                        - \\
  useEffect(() => {

    const params = new URLSearchParams(window.location.search)
    const ok     = params.get('connected')
    const err    = params.get('connect_error')
    if (!ok && !err) return

    if (ok === 'discord') {
      toast.success('Discord connected.')
    } else if (err) {
      const __messages: Record<string, string> = {
        discord_taken : 'That Discord account is already linked to another account.',
        already_linked: 'This account already has a different Discord linked. Disconnect it first.',
        no_session    : 'Your session expired. Please sign in and try again.',
        token_failed  : "Couldn't save your Discord connection. Try again.",
      }
      toast.danger(__messages[err] ?? "Couldn't connect Discord. Try again.")
    }

    router.replace('/integrations/discord')

  }, [router])

  const open_manage = useCallback((g: guild_entry) => {
    if (g.status !== 'bound') {
      toast.danger(g.status === 'conflict'
        ? `${g.guild_name} is owned by another account. Ask support to release it.`
        : 'Integration management permission is required to connect this server.')
      return
    }
    // - Manage page lives at /integrations/discord/[guild_id] — Phase 4 ships the actual view. - \\
    // - until then, the route 404s; surface a toast hint so the click does not feel broken.     - \\
    router.push(`/integrations/discord/${g.guild_id}`)
  }, [router])

  const start_regrant = useCallback(() => {
    // - mode=connect LINKS Discord to the CURRENT account (sets discord_id + stores the OAuth token)    - \\
    // - instead of logging in by discord_id. without it an email/password account (discord_id=null)     - \\
    // - never gets a token row, so this banner would persist forever even after granting access.        - \\
    // - server picks prompt=none/consent from the current account's stored scope.                       - \\
    // - api_url() prepends NEXT_PUBLIC_API_URL so top-level navigation (which bypasses the fetch         - \\
    // - interceptor) lands on api.luaegis.net in prod — without it the relative path 404s on            - \\
    // - luaegis.net under 4-subdomain routing.                                                          - \\
    window.location.href = api_url('/api/v3/auth/by-discord?mode=connect&return=/integrations/discord')
  }, [])

  return (
    <div className="w-full space-y-6">

      {/* - page header — same pattern as Users / Rewards tabs; icon matches sidebar nav (LinkCircle) - */}
      <div className="flex items-center gap-2.5">
        <LinkCircle size={18} color="currentColor" weight="Bold" className="text-foreground/50" />
        <span className="text-base font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
          Discord Bot
        </span>
      </div>

      {/* - LOADING SKELETON - */}
      {state === 'loading' && (
        <Card className="overflow-hidden">
          <div className="p-6 space-y-3">
            <Skeleton className="h-4 w-48 rounded" />
            <Skeleton className="h-3 w-full max-w-md rounded" />
            <Skeleton className="h-3 w-2/3 max-w-sm rounded" />
          </div>
        </Card>
      )}

      {/* - ERROR BANNER - */}
      {state === 'error' && (
        <Card className="bg-danger/5 border border-danger/20">
          <div className="p-4 flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-danger/15 flex items-center justify-center shrink-0">
              <DangerCircle size={20} color="rgb(248,113,113)" weight="Bold" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[13.5px] font-medium text-foreground">Couldn't load your servers</p>
              <p className="text-[12px] text-foreground/50 truncate">{error ?? 'Unknown error.'}</p>
            </div>
            <Button variant="danger-soft" size="sm" onPress={() => fetch_bots(true)}>
              <Refresh size={14} color="currentColor" weight="Bold" />
              Try again
            </Button>
          </div>
        </Card>
      )}

      {/* - REGRANT BANNER — user needs to re-auth with `guilds` scope. takes over the page until they re-grant. - */}
      {state === 'loaded' && regrant_required && (
        <Card>
          <div className="p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="flex-1 min-w-[260px] flex items-start gap-3">
              <Lock size={22} color="currentColor" weight="Bold" className="shrink-0 mt-0.5 text-foreground/90" />
              <div className="space-y-1">
                <p className="text-[15px] font-medium text-foreground">Grant access to your Discord servers</p>
                <p className="text-[13px] text-foreground/45 leading-relaxed max-w-md">
                  Sign in again to let us read your Discord server list. We'll connect the bot for you.
                </p>
              </div>
            </div>
            <button
              type     ="button"
              onClick  ={start_regrant}
              aria-label="Sign in again to grant Discord access"
              className={cn(
                'shrink-0 inline-flex items-center gap-2 rounded-full font-medium text-white',
                'bg-[#5865F2] hover:bg-[#4752c4] active:bg-[#3c45a5]',
                'transition-colors duration-150',
                'px-5 py-2.5 text-[14px]',
                'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5865F2]/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
              )}
            >
              <DiscordLogo size={18} />
              Sign in again
            </button>
          </div>
        </Card>
      )}

      {/* - LOADED + HAS GUILDS — list + Add another card below - */}
      {state === 'loaded' && !regrant_required && has_guilds && (
        <>
          <div className="t-panel-slide" data-open="true">
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <p className="text-[12px] font-medium text-foreground/55">
                  Connected servers
                </p>
                <button
                  type     ="button"
                  onClick  ={() => fetch_bots(true)}
                  className="text-[12px] font-medium text-foreground/40 hover:text-foreground/70 transition-colors flex items-center gap-1.5"
                  aria-label="Rescan servers"
                >
                  <Refresh size={11} color="currentColor" weight="Bold" />
                  Rescan
                </button>
              </div>
              <Card>
                <ul className="p-2 space-y-0.5">
                  {guilds.map((g) => (
                    <li key={g.guild_id}>
                      <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-foreground/[0.04] transition-colors">
                        {g.guild_icon_url ? (
                          <Image
                            src   ={g.guild_icon_url}
                            alt   ={`${g.guild_name} icon`}
                            width ={36}
                            height={36}
                            className="w-9 h-9 rounded-full shrink-0 ring-1 ring-foreground/10 object-cover"
                            unoptimized
                          />
                        ) : (
                          <div
                            aria-hidden="true"
                            className="w-9 h-9 rounded-full shrink-0 ring-1 ring-foreground/10 flex items-center justify-center text-[12px] font-medium text-foreground/80"
                            style={{ background: __guild_gradient(g.guild_id) }}
                          >
                            {g.guild_name.slice(0, 1).toUpperCase()}
                          </div>
                        )}
                        <div className="flex-1 min-w-0">
                          <p className="text-[13.5px] font-medium text-foreground truncate flex items-center gap-2">
                            {g.guild_name}
                            {g.status === 'conflict' && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-300 bg-amber-500/10 ring-1 ring-amber-500/30 px-1.5 py-0.5 rounded">
                                <Lock size={10} color="currentColor" weight="Bold" />
                                Owned by another account
                              </span>
                            )}
                            {g.status === 'unbound' && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-foreground/50 bg-foreground/5 ring-1 ring-foreground/10 px-1.5 py-0.5 rounded">
                                <Lock size={10} color="currentColor" weight="Bold" />
                                View only
                              </span>
                            )}
                          </p>
                          <p className="text-[12px] text-foreground/40 truncate">
                            {g.status === 'conflict'
                              ? 'Ask support to release this binding.'
                              : g.status === 'unbound'
                                ? 'Integration management permission is required to connect it.'
                              : g.project_uuid
                                ? (g.panel_set ? 'Panel posted · project linked' : 'Project linked')
                                : 'No project linked'}
                          </p>
                        </div>
                        <Button
                          variant   ="ghost"
                          size      ="sm"
                          onPress   ={() => open_manage(g)}
                          isDisabled={g.status !== 'bound'}
                          className ="!text-foreground/85 hover:!text-foreground"
                        >
                          Manage
                          <AltArrowRight size={14} color="currentColor" />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          </div>

          <ConnectServerCard bot_app_id={bot_app_id} can_manage={can_manage} variant="inline" />
        </>
      )}

      {/* - LOADED + EMPTY — hero "Connect a Discord server" CTA - */}
      {state === 'loaded' && !regrant_required && !has_guilds && (
        <ConnectServerCard bot_app_id={bot_app_id} can_manage={can_manage} variant="hero" />
      )}

    </div>
  )
}
