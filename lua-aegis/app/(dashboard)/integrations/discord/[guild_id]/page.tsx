'use client'

// - lua-aegis Manage server page — slide-over detail view from /integrations/discord. fetches the - \\
// - full per-guild config (binding + panels + channels + roles) and lets the user inline-edit:     - \\
// - panel title/description/roles/loader, utility (mod log channel or webhook), bot per-guild       - \\
// - appearance (Max plan only), and logout.                                                          - \\
import { useState, useEffect, useCallback, useMemo, useRef, use } from 'react'
import { createPortal }                                   from 'react-dom'
import { motion, AnimatePresence }                        from 'motion/react'
import Image                                              from 'next/image'
import dynamic                                            from 'next/dynamic'
import { useRouter }                                       from 'next/navigation'
import type { Key }                                       from '@heroui/react'
import { Autocomplete, ListBox, EmptyState, useFilter }   from '@heroui/react'
import { Refresh,
         DangerCircle,
         DangerTriangle,
         TrashBinTrash,
         FolderError,
         InfoCircle,
         Lock,
         CloseCircle,
         Camera }                      from '@solar-icons/react'
import { cn, csrf_fetch }              from '@/lib/utils'
import { Button }                       from '@hui-component/button'
import { Card }                         from '@hui-component/card'
import { Skeleton }                     from '@hui-component/skeleton'
import { Input, SearchField }           from '@hui-component/input'
import { Chip }                         from '@hui-component/chip'
import { Switch }                       from '@hui-component/switch'
import { Accordion }                    from '@hui-component/accordion'
import { AppModal,
         useOverlayState }              from '@hui-component/modal'
import { toast }                        from '@hui-component/toast'
import { useSession }                   from '@/components/layout/layout_components'
import { useWorkspace }                 from '@/components/layout/workspace_provider'

// - lazy-load the Luau loader editor (Shiki client highlighter) so its bundle stays off other routes. - \\
const LoaderScriptEditor = dynamic(
  () => import('@/components/integrations/loader_script_editor').then(m => m.LoaderScriptEditor),
  { ssr: false },
)

// !!! TYPES !!! \\

interface panel_data {
  id                            : string
  channel_id                    : string
  message_id                    : string | null
  project_uuid                  : string | null
  manager_role_id               : string | null
  buyer_role_id                 : string | null
  panel_title                   : string | null
  panel_description             : string | null
  loader_script_text            : string | null
  auto_role_sync                : boolean
  auto_unwhitelist_expired_keys : boolean
  created_at                    : string
}

interface binding_data {
  guild_id          : string
  account_id        : string
  modlog_channel_id : string | null
  modlog_webhook_url: string | null
  created_at        : string
  updated_at        : string
}

interface channel_data { id: string; name: string; type: number; parent_id: string | null }
interface role_data    { id: string; name: string; color: number }

interface bot_member_payload {
  user_id          : string | null
  nick             : string | null
  avatar_url       : string | null      // - EFFECTIVE preview URL: per-guild override > bot's global default - \\
  banner_url       : string | null
  global_avatar_url: string | null      // - bot's default (used when no per-guild override + reset to bring it back) - \\
  global_banner_url: string | null
  has_custom_avatar: boolean
  has_custom_banner: boolean
  current_username  : string | null     // - bot's Discord username (read-only display) - \\
  current_bio       : string | null     // - bot's application description / "About Me" — global, set via Dev Portal - \\
  current_member_bio: string | null     // - per-guild bot bio (editable; dashboard cache, hydrates the desc field) - \\
}

interface guild_summary {
  id      : string
  name    : string
  icon_url: string | null
}

interface guild_detail {
  binding   : binding_data
  guild     : guild_summary | null
  panels    : panel_data[]
  channels  : channel_data[]
  roles     : role_data[]
  bot_member: bot_member_payload | null
}

// - staged bot-appearance edits. presence of a key = field is dirty. value semantics:                  - \\
// -   string  → new value (data URL for avatar/banner, plain text for nick/desc)                       - \\
// -   null    → reset to default (per-guild override cleared)                                          - \\
// - undefined → no change (key absent from object)                                                     - \\
interface bot_appearance_draft {
  avatar?: string | null
  banner?: string | null
  nick  ?: string | null
  desc  ?: string | null
}

type fetch_state = 'loading' | 'loaded' | 'error' | 'not_found'

// !!! HELPERS !!! \\

function __format_channel(c: channel_data): string {
  return `#${c.name}`
}

// !!! INLINE SEARCHABLE PICKER !!! \\

interface dropdown_item { id: string; label: string }

/**
 * @description Autocomplete-backed single-selection picker with built-in search. wraps HeroUI's
 *   Autocomplete + SearchField + ListBox so the channel and role pickers can be filtered as the user
 *   types (handy when a server has many channels / roles).
 */
function DropdownPicker({
  value,
  items,
  placeholder,
  on_change,
  disabled = false,
  aria_label,
}: {
  value      : string | null
  items      : dropdown_item[]
  placeholder: string
  on_change  : (next: string | null) => void
  disabled  ?: boolean
  aria_label : string
}) {
  // - case-insensitive substring match, same pattern as the HeroUI Autocomplete example. - \\
  const { contains } = useFilter({ sensitivity: 'base' })

  return (
    <Autocomplete
      selectionMode="single"
      value        ={value as Key | null}
      onChange     ={(k) => on_change((k as string | null) ?? null)}
      isDisabled   ={disabled}
      aria-label   ={aria_label}
      className    ="w-full"
    >
      <Autocomplete.Trigger className="w-full justify-between bg-foreground/[0.06] border border-foreground/[0.08] hover:bg-foreground/[0.08]">
        {/* - render-prop so we can supply our own placeholder copy + dimmer color when nothing's picked. - */}
        <Autocomplete.Value>
          {({ defaultChildren, isPlaceholder }) => (
            <span className={cn('truncate', isPlaceholder ? 'text-foreground/40' : 'text-foreground')}>
              {isPlaceholder ? placeholder : defaultChildren}
            </span>
          )}
        </Autocomplete.Value>
        <Autocomplete.ClearButton />
        <Autocomplete.Indicator />
      </Autocomplete.Trigger>
      <Autocomplete.Popover>
        <Autocomplete.Filter filter={contains}>
          <SearchField autoFocus name="search" variant="secondary">
            <SearchField.Group>
              <SearchField.SearchIcon />
              <SearchField.Input placeholder="Search…" />
              <SearchField.ClearButton />
            </SearchField.Group>
          </SearchField>
          <ListBox renderEmptyState={() => <EmptyState>No results found</EmptyState>}>
            {items.map(i => (
              <ListBox.Item key={i.id} id={i.id} textValue={i.label}>
                {i.label}
                <ListBox.ItemIndicator />
              </ListBox.Item>
            ))}
          </ListBox>
        </Autocomplete.Filter>
      </Autocomplete.Popover>
    </Autocomplete>
  )
}

// !!! COMPONENT !!! \\

/**
 * @description Manage server page — fetches detail, lets user edit panels + utility, save with one
 *   button at bottom-right. follows the dashboard's session-cookie + CSRF-header pattern.
 * @param {{ params: Promise<{ guild_id: string }> }} props
 * @returns {JSX.Element}
 */
export default function ManageServerPage({ params }: { params: Promise<{ guild_id: string }> }) {

  const { guild_id }       = use(params)
  const router             = useRouter()
  const { user }           = useSession()
  const { can }            = useWorkspace()
  const can_manage         = can('integrations_manage')
  const is_max_plan        = user?.role === 'max' || user?.role === 'enterprise'  // - legacy enterprise = max - \\

  const [state, set_state] = useState<fetch_state>('loading')
  const [detail, set_detail] = useState<guild_detail | null>(null)
  const [error, set_error] = useState<string | null>(null)

  // - per-panel edit drafts (only fields the user has touched are present) - \\
  const [panel_drafts, set_panel_drafts] = useState<Record<string, Partial<panel_data>>>({})
  // - which Accordion items are open. starts empty; any panel that becomes dirty is force-opened. - \\
  const [expanded_panels, set_expanded_panels] = useState<Set<string>>(new Set())
  // - utility draft: channel xor webhook — null means "no change", explicit value (string or null) means dirty - \\
  const [utility_draft, set_utility_draft] = useState<{ modlog_channel_id?: string | null; modlog_webhook_url?: string | null }>({})
  // - bot appearance draft: avatar/banner/nick/desc. avatar/banner values are base64 data URLs (uploads) - \\
  // - or null (staged reset). undefined means "no change". desc is client-only until backend wires it.   - \\
  const [bot_draft, set_bot_draft] = useState<bot_appearance_draft>({})

  const [saving, set_saving]            = useState<boolean>(false)
  const [logging_out, set_logging_out]  = useState<boolean>(false)
  const logout_modal                    = useOverlayState()

  // - SSR guard for the save bar portal — document is undefined on the server, so we render the bar  - \\
  // - only after mount. without this, hydration would throw or the portal target wouldn't exist yet.  - \\
  const [mounted, set_mounted] = useState<boolean>(false)
  useEffect(() => { set_mounted(true) }, [])

  // - count of individual dirty fields across all sections, drives the floating save bar copy. - \\
  const dirty_count = useMemo(() => {
    let n = 0
    for (const d of Object.values(panel_drafts)) n += Object.keys(d).length
    n += Object.keys(utility_draft).length
    n += Object.keys(bot_draft).length
    return n
  }, [panel_drafts, utility_draft, bot_draft])
  const has_dirty = dirty_count > 0

  // !!! FETCH !!! \\

  const fetch_detail = useCallback(async () => {

    set_state('loading')
    set_error(null)

    try {
      const res = await fetch(`/api/v3/integrations/discord/guilds/${guild_id}`, {
        method     : 'GET',
        // - include keeps the session cookie when the interceptor targets the API subdomain. - \\
        credentials: 'include',
        cache      : 'no-store',
      })

      if (res.status === 404) {
        set_state('not_found')
        return
      }

      const json = await res.json() as { success: boolean; data?: guild_detail; error?: string }
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error || `Request failed (${res.status})`)
      }

      set_detail(json.data)
      set_panel_drafts({})
      set_utility_draft({})
      set_bot_draft({})
      set_state('loaded')

    } catch (e) {
      set_error((e as Error).message)
      set_state('error')
    }

  }, [guild_id])

  useEffect(() => { fetch_detail() }, [fetch_detail])

  // !!! PANEL EDIT !!! \\

  const update_panel_draft = useCallback((panel_id: string, patch: Partial<panel_data>) => {
    set_panel_drafts(prev => ({
      ...prev,
      [panel_id]: { ...(prev[panel_id] ?? {}), ...patch },
    }))
  }, [])

  const remove_panel = useCallback(async (panel_id: string) => {
    if (!confirm('Remove this panel? The Discord message will be deleted too.')) return

    try {
      const res = await csrf_fetch(`/api/v3/integrations/discord/guilds/${guild_id}/panels/${panel_id}`, {
        method: 'DELETE',
      })
      const json = await res.json() as { success: boolean; error?: string }
      if (!res.ok || !json.success) throw new Error(json.error || `Failed (${res.status})`)

      toast.success('Panel removed')
      set_panel_drafts(prev => {
        const next = { ...prev }
        delete next[panel_id]
        return next
      })
      set_detail(prev => prev
        ? { ...prev, panels: prev.panels.filter(p => p.id !== panel_id) }
        : prev,
      )
    } catch (e) {
      toast.danger((e as Error).message)
    }
  }, [guild_id])

  // !!! SAVE !!! \\

  const save_all = useCallback(async () => {

    if (!detail || !has_dirty || saving) return
    set_saving(true)

    const errors: string[] = []

    // - save utility first - \\
    if (Object.keys(utility_draft).length > 0) {
      try {
        const res = await csrf_fetch(`/api/v3/integrations/discord/guilds/${guild_id}`, {
          method : 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body   : JSON.stringify(utility_draft),
        })
        const json = await res.json() as { success: boolean; data?: { binding: binding_data }; error?: string }
        if (!res.ok || !json.success) throw new Error(json.error || `Utility save failed (${res.status})`)
        if (json.data?.binding) {
          set_detail(prev => prev ? { ...prev, binding: { ...prev.binding, ...json.data!.binding } } : prev)
        }
      } catch (e) {
        errors.push(`Utility: ${(e as Error).message}`)
      }
    }

    // - save each dirty panel - \\
    for (const [panel_id, patch] of Object.entries(panel_drafts)) {
      if (Object.keys(patch).length === 0) continue
      try {
        const res = await csrf_fetch(`/api/v3/integrations/discord/guilds/${guild_id}/panels/${panel_id}`, {
          method : 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body   : JSON.stringify(patch),
        })
        const json = await res.json() as { success: boolean; data?: { panel: panel_data }; error?: string }
        if (!res.ok || !json.success) throw new Error(json.error || `Panel save failed (${res.status})`)
        if (json.data?.panel) {
          const updated_panel = json.data.panel
          set_detail(prev => prev
            ? { ...prev, panels: prev.panels.map(p => p.id === panel_id ? { ...p, ...updated_panel } : p) }
            : prev,
          )
        }
      } catch (e) {
        errors.push(`Panel ${panel_id.slice(0, 6)}: ${(e as Error).message}`)
      }
    }

    // - save bot appearance (avatar/banner/nick/bio). all four go to PATCH /guilds/{id}/members/@me;     - \\
    // - bio is ALSO persisted dashboard-side by the controller so it survives a reload (Discord's GET      - \\
    // - member object doesn't echo the per-guild bio back).                                               - \\
    let bot_saved = false
    if (Object.keys(bot_draft).length > 0) {
      const payload: { avatar?: string | null; banner?: string | null; nick?: string | null; bio?: string | null } = {}
      if ('avatar' in bot_draft) payload.avatar = bot_draft.avatar ?? null
      if ('banner' in bot_draft) payload.banner = bot_draft.banner ?? null
      if ('nick'   in bot_draft) {
        const v = bot_draft.nick
        payload.nick = (typeof v === 'string' && v.trim().length === 0) ? null : (v ?? null)
      }
      if ('desc'   in bot_draft) {
        const v = bot_draft.desc
        payload.bio = (typeof v === 'string' && v.trim().length === 0) ? null : (v ?? null)
      }

      if (Object.keys(payload).length > 0) {
        try {
          const res = await csrf_fetch(`/api/v3/integrations/discord/guilds/${guild_id}/bot-appearance`, {
            method : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body   : JSON.stringify(payload),
          })
          const json = await res.json() as { success: boolean; error?: string; code?: string }
          if (!res.ok || !json.success) {
            if (json.code === 'PLAN_REQUIRED') throw new Error('Bot settings need the Max plan')
            if (json.code === 'FORBIDDEN')     throw new Error("The bot can't do this here. Re-invite it to refresh its permissions.")
            throw new Error(json.error || `Bot settings save failed (${res.status})`)
          }
          bot_saved = true
        } catch (e) {
          errors.push(`Bot settings: ${(e as Error).message}`)
        }
      }
    }

    set_saving(false)

    if (errors.length === 0) {
      toast.success('Changes saved')
      set_panel_drafts({})
      set_utility_draft({})
      set_bot_draft({})
      // - bot-appearance save needs a fresh GET to surface the new avatar/banner CDN URLs (cache busted server-side). - \\
      if (bot_saved) fetch_detail()
    } else {
      toast.danger(errors.join(' · '))
    }

  }, [detail, has_dirty, saving, guild_id, utility_draft, panel_drafts, bot_draft, fetch_detail])

  // !!! LOGOUT !!! \\

  const do_logout = useCallback(async () => {

    set_logging_out(true)
    try {
      const res = await csrf_fetch(`/api/v3/integrations/discord/guilds/${guild_id}`, {
        method: 'DELETE',
      })
      const json = await res.json() as { success: boolean; error?: string }
      if (!res.ok || !json.success) throw new Error(json.error || `Logout failed (${res.status})`)

      toast.success('Server disconnected')
      router.push('/integrations/discord')
    } catch (e) {
      toast.danger((e as Error).message)
      set_logging_out(false)
    }

  }, [guild_id, router])

  // !!! RENDER !!! \\

  // - LOADING - \\
  if (state === 'loading') {
    return (
      <div className="w-full space-y-7">
        <Skeleton className="h-6 w-48 rounded" />
        <Card>
          <div className="p-6 space-y-3">
            <Skeleton className="h-4 w-36 rounded" />
            <Skeleton className="h-3 w-full max-w-md rounded" />
            <Skeleton className="h-3 w-2/3 max-w-sm rounded" />
          </div>
        </Card>
      </div>
    )
  }

  // - ERROR / NOT FOUND - \\
  if (state === 'error' || state === 'not_found') {
    return (
      <div className="w-full space-y-4">
        <Card className={state === 'not_found' ? '' : 'bg-danger/5 border-danger/20'}>
          <div className="p-6 flex items-center gap-3">
            <div className={cn(
              'w-10 h-10 rounded-xl flex items-center justify-center shrink-0',
              state === 'not_found' ? 'bg-foreground/[0.06]' : 'bg-danger/15',
            )}>
              {state === 'not_found'
                ? <FolderError  size={20} color="currentColor" weight="Bold" className="text-foreground/55" />
                : <DangerCircle size={20} color="rgb(248,113,113)"        weight="Bold" />
              }
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-medium text-foreground">
                {state === 'not_found' ? 'Server not found' : "Couldn't load this server"}
              </p>
              <p className="text-[12px] text-foreground/50">
                {state === 'not_found'
                  ? "You don't have access here, or this server isn't connected to your account."
                  : (error ?? 'Unknown error.')}
              </p>
            </div>
            {state === 'error' && (
              <Button variant="danger-soft" size="sm" onPress={fetch_detail}>
                <Refresh size={14} color="currentColor" weight="Bold" />
                Try again
              </Button>
            )}
          </div>
        </Card>
      </div>
    )
  }

  if (!detail) return null

  if (!can_manage) {
    return (
      <div className="w-full space-y-6">
        <div>
          <h1 className="text-lg font-semibold text-foreground" style={{ letterSpacing: '-0.3px' }}>Server details</h1>
          <p className="mt-1 text-[13px] text-foreground/55">You have read-only access to {detail.guild?.name ?? 'this server'}.</p>
        </div>
        <Card>
          <Card.Header>
            <Card.Title>Linked projects</Card.Title>
            <Card.Description>Integration management permission is required to edit panels or bot settings.</Card.Description>
          </Card.Header>
          <Card.Content className="space-y-2">
            {detail.panels.length === 0 ? (
              <p className="py-4 text-[12px] text-foreground/35">No projects are linked.</p>
            ) : detail.panels.map(panel => {
              const channel = detail.channels.find(item => item.id === panel.channel_id)
              return (
                <div key={panel.id} className="rounded-2xl bg-foreground/[0.035] px-4 py-3">
                  <p className="text-[13px] text-foreground/75">{panel.panel_title || 'Discord panel'}</p>
                  <p className="mt-0.5 text-[11px] text-foreground/35">{channel ? __format_channel(channel) : `#${panel.channel_id}`}</p>
                </div>
              )
            })}
          </Card.Content>
        </Card>
      </div>
    )
  }

  // - LOADED - \\
  return (
    <div className="w-full space-y-6 pb-24">

      {/* - HEADER - */}
      <div className="space-y-3">
        <div>
          <h1 className="text-lg font-semibold text-foreground" style={{ letterSpacing: '-0.3px' }}>
            Manage server
          </h1>
          <p className="text-[13px] text-foreground/55 mt-1">
            Manage your projects and bot settings in{' '}
            <span className="text-foreground/85 font-medium">{detail.guild?.name ?? 'this server'}</span>.
          </p>
        </div>
      </div>

      {/* - LINKED PROJECTS - */}
      <div className="space-y-5">
        <h2 className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
          Linked projects
        </h2>

        {detail.panels.length === 0 ? (
          <Card>
            <div className="p-5 flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-foreground/[0.06] flex items-center justify-center shrink-0">
                <InfoCircle size={18} color="currentColor" weight="Bold" className="text-foreground/55" />
              </div>
              <div>
                <p className="text-[14px] font-medium text-foreground">No projects linked yet</p>
                <p className="text-[12.5px] text-foreground/45 mt-1 leading-relaxed">
                  Use <code className="text-foreground/65 bg-foreground/[0.06] px-1.5 py-0.5 rounded text-[11.5px]">/set_panel</code> in Discord to wire a project to a channel.
                </p>
              </div>
            </div>
          </Card>
        ) : (
          <Accordion
            variant               ="surface"
            allowsMultipleExpanded ={true}
            expandedKeys           ={expanded_panels}
            onExpandedChange       ={(keys) => set_expanded_panels(new Set(Array.from(keys as Set<Key>).map(String)))}
          >
            {detail.panels.map(panel => {
              const draft     = panel_drafts[panel.id] ?? {}
              const has_draft = Object.keys(draft).length > 0
              const channel   = detail.channels.find(c => c.id === panel.channel_id)
              return (
                <Accordion.Item key={panel.id} id={panel.id}>
                  <Accordion.Heading>
                    <Accordion.Trigger>
                      <div className="flex-1 min-w-0 text-left">
                        <p className="text-[14px] font-medium text-foreground truncate flex items-center gap-2">
                          {channel ? __format_channel(channel) : `#${panel.channel_id}`}
                          {has_draft && (
                            <span className="inline-flex h-1.5 w-1.5 rounded-full bg-amber-400 shrink-0" title="Unsaved changes" />
                          )}
                        </p>
                        <p className="text-[11.5px] text-foreground/40">
                          Panel · created {new Date(panel.created_at).toLocaleDateString()}
                        </p>
                      </div>
                      <Accordion.Indicator />
                    </Accordion.Trigger>
                  </Accordion.Heading>
                  <Accordion.Panel>
                    <Accordion.Body>
                      <PanelCard
                        panel    ={panel}
                        draft    ={draft}
                        channels ={detail.channels}
                        roles    ={detail.roles}
                        on_change={(patch) => update_panel_draft(panel.id, patch)}
                        on_remove={() => remove_panel(panel.id)}
                      />
                    </Accordion.Body>
                  </Accordion.Panel>
                </Accordion.Item>
              )
            })}
          </Accordion>
        )}
      </div>

      {/* - UTILITY: MOD LOG - */}
      <div className="space-y-5">
        <h2 className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
          Moderation logs
        </h2>
        <UtilitySection
          binding   ={detail.binding}
          draft     ={utility_draft}
          channels  ={detail.channels}
          on_change ={(patch) => set_utility_draft(prev => ({ ...prev, ...patch }))}
        />
      </div>

      {/* - BOT SETTINGS (Max plan only) - */}
      <div className="space-y-5">
        <div className="flex items-center gap-2.5">
          <h2 className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
            Bot settings
          </h2>
          <Chip color="warning" variant="soft" size="sm">Max plan</Chip>
        </div>
        <BotSettingsSection
          unlocked  ={is_max_plan}
          bot_member={detail.bot_member}
          draft     ={bot_draft}
          on_change ={(patch) => set_bot_draft(prev => ({ ...prev, ...patch }))}
        />
      </div>

      {/* - DANGER ZONE — solid surface, no border; warning icon next to the row title carries the signal. - */}
      <div className="space-y-5">
        <h2 className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
          Danger zone
        </h2>
        <Card>
          <div className="p-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex-1 min-w-[260px]">
              <div className="flex items-center gap-1.5">
                <DangerTriangle size={14} color="rgb(248,113,113)" weight="Bold" className="shrink-0" />
                <p className="text-[14px] font-medium text-foreground leading-none">Logout from this server</p>
              </div>
              <p className="text-[12.5px] text-foreground/55 mt-1.5 leading-relaxed">
                Disconnects this server from your account. The bot stays in Discord but stops answering to you. If you're still admin, the next scan reconnects it (same as <code className="text-foreground/70 bg-foreground/[0.05] px-1.5 py-0.5 rounded text-[11.5px]">/logout</code>). To remove the bot completely, kick it from the server.
              </p>
            </div>
            <Button variant="danger-soft" size="md" onPress={logout_modal.open}>
              Logout
            </Button>
          </div>
        </Card>
      </div>

      {/* - LOGOUT CONFIRM MODAL - */}
      <AppModal
        state ={logout_modal}
        title ="Logout from this server?"
        size  ="sm"
        footer={
          <>
            <Button slot="close" variant="secondary" isDisabled={logging_out}>Cancel</Button>
            <Button variant="danger" onPress={do_logout} isDisabled={logging_out}>
              {logging_out ? 'Logging out…' : 'Logout'}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-[13.5px] text-foreground/70 leading-relaxed">
          <p>
            This removes the API key on this server. Anything that uses it (HWID reset, key checks) will stop working until you add a new API key.
          </p>
          <p>
            Your settings won't change. Panel messages and configurations stay exactly as they are.
          </p>
        </div>
      </AppModal>

      {/* - FLOATING SAVE BAR (bottom-center, portaled to document.body). the dashboard shell is a    - */}
      {/* - transformed motion.div, which would otherwise contain any position:fixed descendant and   - */}
      {/* - make it scroll with content. portal escapes the transformed ancestor. AnimatePresence       - */}
      {/* - drives a slide-up + fade entrance and the reverse on dismissal.                              - */}
      {mounted && createPortal(
        <AnimatePresence>
          {has_dirty && (
            <motion.div
              key       ="save-bar"
              initial   ={{ opacity: 0, y: 24, scale: 0.97 }}
              animate   ={{ opacity: 1, y: 0,  scale: 1     }}
              exit      ={{ opacity: 0, y: 16, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 380, damping: 32, mass: 0.7 }}
              className ="fixed bottom-6 inset-x-2 sm:inset-x-4 z-[60] flex justify-center pointer-events-none"
            >
              <div className="pointer-events-auto max-w-full rounded-full bg-background/95 backdrop-blur border border-foreground/10 shadow-[0_8px_24px_-4px_rgba(0,0,0,0.6)]">
                <div className="px-3 py-2 pl-4 flex items-center gap-2.5">

                  {/* - red status dot — pulses gently to signal pending changes - */}
                  <span className="relative flex items-center justify-center shrink-0" aria-hidden="true">
                    <motion.span
                      className="absolute inline-flex h-2 w-2 rounded-full bg-red-500"
                      animate ={{ opacity: [0.55, 0, 0.55], scale: [1, 1.9, 1] }}
                      transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
                    />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-red-500" />
                  </span>

                  <span className="text-[12.5px] text-foreground/75 whitespace-nowrap min-w-0 truncate">
                    You have {dirty_count} unsaved {dirty_count === 1 ? 'setting' : 'settings'}.
                  </span>

                  <Button
                    variant   ="secondary"
                    size      ="sm"
                    onPress   ={() => { set_panel_drafts({}); set_utility_draft({}); set_bot_draft({}) }}
                    isDisabled={saving}
                  >
                    Cancel
                  </Button>
                  <Button variant="primary" size="sm" onPress={save_all} isDisabled={saving}>
                    {saving ? 'Saving…' : 'Save'}
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}

    </div>
  )
}

// !!! SUBCOMPONENTS !!! \\

function PanelCard({
  panel,
  draft,
  channels,
  roles,
  on_change,
  on_remove,
}: {
  panel    : panel_data
  draft    : Partial<panel_data>
  channels : channel_data[]
  roles    : role_data[]
  on_change: (patch: Partial<panel_data>) => void
  on_remove: () => void
}) {

  // - effective value: draft overrides original. Used by inputs / selects for current-value display. - \\
  const eff = <K extends keyof panel_data>(key: K): panel_data[K] => (key in draft ? draft[key] as panel_data[K] : panel[key])

  return (
    <div className="space-y-4">

      {/* roles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <label className="text-[11px] text-foreground/50">Manager role</label>
          <DropdownPicker
            value      ={eff('manager_role_id') ?? null}
            items      ={roles.map(r => ({ id: r.id, label: r.name }))}
            placeholder="— pick a role —"
            on_change  ={(next) => on_change({ manager_role_id: next })}
            aria_label ="Manager role"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-[11px] text-foreground/50">Buyer role</label>
          <DropdownPicker
            value      ={eff('buyer_role_id') ?? null}
            items      ={roles.map(r => ({ id: r.id, label: r.name }))}
            placeholder="— pick a role —"
            on_change  ={(next) => on_change({ buyer_role_id: next })}
            aria_label ="Buyer role"
          />
        </div>
      </div>

      {/* auto role sync — whitelist grants the buyer role, unwhitelist removes it. off keeps the manual button flow. */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <div className="flex flex-col gap-1 min-w-0">
            <label className="text-[11px] text-foreground/50">Auto Add/Delete Role</label>
            <span className="text-[11px] text-foreground/35 leading-snug">Whitelist grants the buyer role · Unwhitelist removes it.</span>
          </div>
          <Switch
            isSelected={!!eff('auto_role_sync')}
            onChange  ={(v) => on_change({ auto_role_sync: v })}
            size      ="sm"
            className ="shrink-0"
            aria-label="Auto add or delete buyer role on whitelist changes"
          >
            <Switch.Control><Switch.Thumb /></Switch.Control>
          </Switch>
        </div>
        <div className="flex items-center justify-between gap-4">
          <div className="flex flex-col gap-1 min-w-0">
            <label className="text-[11px] text-foreground/50">Auto Unwhitelist Expired Keys</label>
            <span className="text-[11px] text-foreground/35 leading-snug">Expired whitelist rows are removed automatically · Buyer role is removed when configured.</span>
          </div>
          <Switch
            isSelected={!!eff('auto_unwhitelist_expired_keys')}
            onChange  ={(v) => on_change({ auto_unwhitelist_expired_keys: v })}
            size      ="sm"
            className ="shrink-0"
            aria-label="Auto unwhitelist expired keys"
          >
            <Switch.Control><Switch.Thumb /></Switch.Control>
          </Switch>
        </div>
      </div>

      {/* title — flex-col so the Input stretches to full width via flex stretch */}
      <div className="flex flex-col gap-1.5">
        <label className="text-[11px] text-foreground/50">Panel title</label>
        <Input
          value      ={eff('panel_title') ?? ''}
          onChange   ={(e) => on_change({ panel_title: e.target.value })}
          placeholder="Get your script"
          aria-label ="Panel title"
          className  ="bg-foreground/[0.06]"
        />
      </div>

      {/* description */}
      <div className="flex flex-col gap-1.5">
        <label className="text-[11px] text-foreground/50">Panel description</label>
        <textarea
          value      ={eff('panel_description') ?? ''}
          onChange   ={(e) => on_change({ panel_description: e.target.value })}
          placeholder="Body text for the embed. Markdown works here."
          rows       ={3}
          aria-label ="Panel description"
          className  ="w-full bg-foreground/[0.06] border border-foreground/10 rounded-lg px-3 py-2 text-[13px] text-foreground placeholder:text-foreground/30 focus:outline-none focus:border-foreground/25 transition-colors resize-y"
        />
      </div>

      {/* loader script — Geist Mono + live Luau syntax colors (overrides the project default). */}
      <div className="flex flex-col gap-1.5">
        <label className="text-[11px] text-foreground/50">Loader script (overrides the project default)</label>
        <LoaderScriptEditor
          value      ={eff('loader_script_text') ?? ''}
          onChange   ={(v) => on_change({ loader_script_text: v })}
          placeholder="Empty falls back to the project's loader."
        />
      </div>

      {/* remove — at the bottom of the body so it's clear-but-not-loud, matching other "danger" affordances. */}
      <div className="pt-1 flex justify-end">
        <button
          type      ="button"
          onClick   ={on_remove}
          aria-label="Remove panel"
          className ="inline-flex items-center gap-1.5 text-[12px] text-foreground/45 hover:text-danger transition-colors px-2 py-1 rounded-md hover:bg-danger/10"
        >
          <TrashBinTrash size={13} color="currentColor" weight="Bold" />
          Remove panel
        </button>
      </div>

    </div>
  )
}

function UtilitySection({
  binding,
  draft,
  channels,
  on_change,
}: {
  binding  : binding_data
  draft    : { modlog_channel_id?: string | null; modlog_webhook_url?: string | null }
  channels : channel_data[]
  on_change: (patch: { modlog_channel_id?: string | null; modlog_webhook_url?: string | null }) => void
}) {

  // - effective values: draft overrides; "null" = clear, undefined = no change - \\
  const eff_channel = 'modlog_channel_id'  in draft ? draft.modlog_channel_id  : binding.modlog_channel_id
  const eff_webhook = 'modlog_webhook_url' in draft ? draft.modlog_webhook_url : binding.modlog_webhook_url

  return (
    <Card>
      <div className="p-5 space-y-4">

        <div className="flex flex-col sm:flex-row sm:items-end gap-3">

          <div className="flex-1 flex flex-col gap-1.5">
            <label className="text-[11px] text-foreground/50">Channel</label>
            <DropdownPicker
              value      ={eff_channel ?? null}
              items      ={channels.map(c => ({ id: c.id, label: __format_channel(c) }))}
              placeholder="— pick a channel —"
              on_change  ={(next) => on_change({ modlog_channel_id: next, modlog_webhook_url: null })}
              disabled   ={(eff_webhook ?? '').length > 0}
              aria_label ="Mod log channel"
            />
          </div>

          {/* OR divider — just the text, no lines - */}
          <div className="flex items-center justify-center sm:pb-2 shrink-0">
            <span className="text-[10px] font-medium text-foreground/35 uppercase tracking-wider">or</span>
          </div>

          <div className="flex-1 flex flex-col gap-1.5">
            <label className="text-[11px] text-foreground/50">Webhook URL</label>
            <Input
              value      ={eff_webhook ?? ''}
              onChange   ={(e) => on_change({ modlog_webhook_url: e.target.value || null, modlog_channel_id: null })}
              placeholder="https://discord.com/api/webhooks/..."
              disabled   ={(eff_channel ?? '').length > 0}
              aria-label ="Mod log webhook URL"
              className  ="bg-foreground/[0.06]"
            />
          </div>

        </div>

        <p className="text-[11.5px] text-foreground/40">
          Pick one. Choosing the other clears this.
        </p>

      </div>
    </Card>
  )
}

// !!! BOT SETTINGS (Max plan) !!! \\

const __nick_max_chars   = 32
const __bio_max_chars    = 190
const __image_max_bytes  = 8 * 1024 * 1024

// - file → base64 data URL. uses FileReader so we never read the file as raw text. - \\
function __read_file_as_data_url(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error ?? new Error('Read failed'))
    reader.onload  = () => resolve(String(reader.result ?? ''))
    reader.readAsDataURL(f)
  })
}

function BotSettingsSection({
  unlocked,
  bot_member,
  draft,
  on_change,
}: {
  unlocked  : boolean
  bot_member: bot_member_payload | null
  draft     : bot_appearance_draft
  on_change : (patch: bot_appearance_draft) => void
}) {

  const avatar_input_ref = useRef<HTMLInputElement | null>(null)
  const banner_input_ref = useRef<HTMLInputElement | null>(null)

  // - effective display values: draft (when defined) > bot_member (otherwise). null in draft = reset to global. - \\
  const eff_nick = draft.nick !== undefined ? (draft.nick ?? '') : (bot_member?.nick ?? '')
  // - desc hydrates from the per-guild member bio (dashboard cache), NOT the global app description. - \\
  const eff_desc = draft.desc !== undefined ? (draft.desc ?? '') : (bot_member?.current_member_bio ?? '')

  // - avatar/banner preview semantics:                                                              - \\
  // -   draft has data URL → show that (user uploaded, not yet saved)                               - \\
  // -   draft has null     → show global default (user staged a reset)                              - \\
  // -   draft undefined    → show bot_member.avatar_url (per-guild override or global fallback)     - \\
  const eff_avatar_url: string | null =
    draft.avatar !== undefined
      ? (draft.avatar === null ? (bot_member?.global_avatar_url ?? null) : draft.avatar)
      : (bot_member?.avatar_url ?? null)
  const eff_banner_url: string | null =
    draft.banner !== undefined
      ? (draft.banner === null ? (bot_member?.global_banner_url ?? null) : draft.banner)
      : (bot_member?.banner_url ?? null)

  // - has_custom drives the Reset × visibility. when draft is null, override is staged to clear → no ×. - \\
  const eff_has_avatar = draft.avatar !== undefined ? draft.avatar !== null : (bot_member?.has_custom_avatar ?? false)
  const eff_has_banner = draft.banner !== undefined ? draft.banner !== null : (bot_member?.has_custom_banner ?? false)

  const stage_avatar = useCallback(async (file: File | null) => {
    if (!file || !unlocked) return
    if (file.size > __image_max_bytes) { toast.danger('Image too large (max 8 MB)'); return }
    try {
      const data_url = await __read_file_as_data_url(file)
      on_change({ avatar: data_url })
    } catch (e) {
      toast.danger((e as Error).message)
    } finally {
      if (avatar_input_ref.current) avatar_input_ref.current.value = ''
    }
  }, [on_change, unlocked])

  const stage_banner = useCallback(async (file: File | null) => {
    if (!file || !unlocked) return
    if (file.size > __image_max_bytes) { toast.danger('Image too large (max 8 MB)'); return }
    try {
      const data_url = await __read_file_as_data_url(file)
      on_change({ banner: data_url })
    } catch (e) {
      toast.danger((e as Error).message)
    } finally {
      if (banner_input_ref.current) banner_input_ref.current.value = ''
    }
  }, [on_change, unlocked])

  return (
    <Card className="relative overflow-hidden">

      {/* - LOCKED OVERLAY for non-Max plans. neutral lock; amber lives only in the Chip badge above. - */}
      {!unlocked && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 backdrop-blur-sm bg-background/60">
          <Lock size={22} color="currentColor" weight="Bold" className="text-foreground/70" />
          <div className="text-center max-w-xs px-4">
            <p className="text-[14px] font-medium text-foreground">Max plan feature</p>
            <p className="text-[12px] text-foreground/55 mt-1 leading-relaxed">
              Give the bot a different avatar, banner, or nickname just for this server. Other servers stay as-is.
            </p>
          </div>
        </div>
      )}

      <div className={cn('p-5', !unlocked && 'select-none')}>

        <p className="text-[11.5px] text-foreground/45 leading-relaxed max-w-md mb-4">
          The bot's profile in this server. PNG, JPG, or GIF up to 8 MB.
        </p>

        {/* two-column layout: profile preview (banner + overlapping avatar) on the left, name fields */}
        {/* on the right. on mobile the columns stack so the visual preview comes first.              */}
        <div className="grid grid-cols-1 sm:grid-cols-[280px_1fr] gap-5 items-start">

          {/* LEFT — banner with avatar overlapping its bottom-left, Discord-style. */}
          <div className="flex flex-col gap-3">

            <div className="relative pb-10">
              <FileSlot
                shape      ="banner"
                preview_url={eff_banner_url}
                has_custom ={eff_has_banner}
                disabled   ={!unlocked}
                input_ref  ={banner_input_ref}
                on_pick    ={stage_banner}
                on_reset   ={() => on_change({ banner: null })}
                aria_label ="Bot banner"
              />

              <div className="absolute -bottom-2 left-3">
                <FileSlot
                  shape      ="avatar"
                  preview_url={eff_avatar_url}
                  has_custom ={eff_has_avatar}
                  disabled   ={!unlocked}
                  input_ref  ={avatar_input_ref}
                  on_pick    ={stage_avatar}
                  on_reset   ={() => on_change({ avatar: null })}
                  aria_label ="Bot avatar"
                />
              </div>
            </div>

            {/* read-only current state — Discord-style identity card: name then bio, no labels. */}
            <div className="px-1 space-y-0.5">
              <p className="text-[15px] font-semibold text-foreground truncate" style={{ letterSpacing: '-0.2px' }}>
                {bot_member?.current_username ?? '—'}
              </p>
              {bot_member?.current_bio && (
                <p className="text-[12px] text-foreground/55 leading-snug whitespace-pre-line">
                  {bot_member.current_bio}
                </p>
              )}
            </div>

          </div>

          {/* RIGHT — nickname + description */}
          <div className="flex flex-col gap-4">

            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] text-foreground/50">Server nickname</label>
              <Input
                value      ={eff_nick}
                onChange   ={(e) => on_change({ nick: e.target.value })}
                placeholder={bot_member?.current_username ?? 'Custom nickname'}
                maxLength  ={__nick_max_chars}
                disabled   ={!unlocked}
                aria-label ="Bot server nickname"
                className  ="bg-foreground/[0.06]"
              />
              <p className="text-[11px] text-foreground/35">
                {eff_nick.length}/{__nick_max_chars} characters
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] text-foreground/50">Server description</label>
              <textarea
                value     ={eff_desc}
                onChange  ={(e) => on_change({ desc: e.target.value })}
                disabled  ={!unlocked}
                maxLength ={__bio_max_chars}
                placeholder={bot_member?.current_bio || 'Short bio for the bot.'}
                rows      ={4}
                aria-label="Bot server description"
                className ="w-full bg-foreground/[0.06] border border-foreground/10 rounded-lg px-3 py-2 text-[13px] text-foreground placeholder:text-foreground/30 focus:outline-none focus:border-foreground/25 transition-colors resize-y disabled:opacity-50 disabled:cursor-not-allowed"
              />
              <p className="text-[11px] text-foreground/35">
                {eff_desc.length}/{__bio_max_chars} characters
              </p>
            </div>

          </div>

        </div>

      </div>
    </Card>
  )
}

function FileSlot({
  shape,
  preview_url,
  has_custom,
  disabled,
  input_ref,
  on_pick,
  on_reset,
  aria_label,
}: {
  shape      : 'avatar' | 'banner'
  preview_url: string | null
  has_custom : boolean
  disabled   : boolean
  input_ref  : React.RefObject<HTMLInputElement | null>
  on_pick    : (file: File | null) => void
  on_reset   : () => void
  aria_label : string
}) {

  const is_avatar = shape === 'avatar'

  // - outer wrapper is overflow-VISIBLE so the Reset × can sit outside the rounded avatar boundary.   - \\
  // - inner "clip" carries overflow-hidden + the rounded mask + the floated ring for the avatar.      - \\
  // - banner uses Discord's native member-banner aspect (~680×240, 17:6) so the preview reads at the   - \\
  // - same proportions users see in their server.                                                       - \\
  const wrapper_cn = is_avatar
    ? 'w-[80px] h-[80px]'
    : 'w-full aspect-[17/6]'

  // - avatar gets the thick ring-offset (matches card bg) so when it overlaps the banner edge it - \\
  // - reads as a floated/inset shape, like Discord's own member profile.                          - \\
  const clip_cn = is_avatar
    ? 'rounded-full ring-4 ring-surface'
    : 'rounded-xl'

  return (
    <div className={cn('group relative', wrapper_cn)}>

      {/* clipped preview + click target — one unit. button overlay sits on top so the whole slot is */}
      {/* click-to-upload + gets focus state cleanly.                                                  */}
      <div
        className={cn(
          'absolute inset-0 overflow-hidden',
          'ring-1 ring-foreground/10',
          'bg-foreground/[0.04]',
          'transition-[transform,box-shadow] duration-200 ease-out',
          is_avatar ? 'hover:scale-[1.04]' : 'hover:ring-foreground/20',
          disabled && 'opacity-60',
          clip_cn,
        )}
      >
        {preview_url ? (
          <Image
            key   ={preview_url}
            src   ={preview_url}
            alt   ={aria_label}
            width ={is_avatar ? 144 : 1360}
            height={is_avatar ? 144 :  480}
            unoptimized
            className={cn('object-cover w-full h-full', 'animate-in fade-in duration-300')}
          />
        ) : (
          <div className={cn(
            'w-full h-full flex items-center justify-center',
            !is_avatar && 'border border-dashed border-foreground/[0.08]',
            is_avatar  && 'bg-foreground/[0.06]',
          )}>
            <Camera size={is_avatar ? 22 : 32} color="currentColor" weight="Bold" className="text-foreground/40" />
          </div>
        )}

        {/* primary click target — full-cover, transparent until hover. */}
        <button
          type      ="button"
          disabled  ={disabled}
          onClick   ={() => input_ref.current?.click()}
          aria-label={preview_url ? `Change ${aria_label.toLowerCase()}` : `Upload ${aria_label.toLowerCase()}`}
          className={cn(
            'absolute inset-0',
            'flex items-center justify-center gap-1.5',
            'bg-black/0 group-hover:bg-black/55 transition-colors duration-150',
            'text-[11px] font-medium text-transparent group-hover:text-foreground',
            'cursor-pointer disabled:cursor-not-allowed',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/40 focus-visible:bg-black/55 focus-visible:text-foreground',
          )}
        >
          <Camera size={is_avatar ? 14 : 18} color="currentColor" weight="Bold" />
          {preview_url ? 'Change' : 'Upload'}
        </button>
      </div>

      {/* reset × — sits OUTSIDE the clipped preview so it can hang off the rounded edge cleanly.  */}
      {/* avatar: bottom-right with a small negative offset (sits at ~5 o'clock outside the circle). */}
      {/* banner: top-right with an inset (regular corner).                                          */}
      {has_custom && (
        <button
          type     ="button"
          onClick  ={(e) => { e.stopPropagation(); on_reset() }}
          disabled ={disabled}
          aria-label={`Reset ${aria_label.toLowerCase()} to default`}
          title    ={`Reset ${aria_label.toLowerCase()} to default`}
          className={cn(
            'absolute z-20',
            'w-6 h-6 rounded-full flex items-center justify-center shrink-0',
            'bg-surface ring-1 ring-foreground/20 text-foreground/80',
            'hover:text-foreground hover:bg-default hover:ring-foreground/35',
            'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
            'transition-opacity duration-150',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/40',
            'disabled:cursor-not-allowed disabled:opacity-40',
            is_avatar
              ? '-bottom-1 -right-1'    // - hangs off the bottom-right of the circle - \\
              : 'top-2 right-2',
          )}
        >
          <CloseCircle size={14} color="currentColor" weight="Bold" />
        </button>
      )}

      <input
        ref      ={input_ref}
        type     ="file"
        accept   ="image/png,image/jpeg,image/gif,image/webp"
        className="hidden"
        onChange ={(e) => on_pick(e.target.files?.[0] ?? null)}
      />
    </div>
  )
}
