import {
  AutocompleteInteraction,
  ButtonInteraction,
  ChatInputCommandInteraction,
  GuildMember,
  ModalSubmitInteraction,
  PermissionFlagsBits,
  StringSelectMenuInteraction,
} from 'discord.js'
import * as component                                              from '@utils/components'
import { get_guild_config, get_api_key }                           from '@managers/guild_config.manager'
import { panels_list_for_guild, bot_guild_panel }                  from '@managers/guild_panels.manager'
import * as aegis                                                  from '@integrations/api/lua_aegis.api'

// - project-centric resolver. every management slash command (whitelist / view / shutdown / message  - \\
// -  / kill / notify / hwid / unwhitelist) routes through resolve_project_or_pick which:               - \\
// -    1. lists guild's panels (bot_guild_panels rows for this guild_id).                              - \\
// -    2. dedupes panels by project_uuid.                                                              - \\
// -    3. intersects with the account's me_projects so revoked / deleted projects don't leak.          - \\
// -    4. filters to projects where the invoker holds at least one panel's manager_role_id (skipped    - \\
// -        when invoker has ManageGuild — admins always pass).                                          - \\
// -    5. decides: 0 → "no panels bound" / "no permission"; 1 → auto-pick; >1 → picker.                 - \\
// - the same filter + gate applies to resolve_project_for_button (defense in depth on click) and the   - \\
// -  silent variant used by autocomplete handlers.                                                      - \\
// - this avoids re-importing from @utils/permissions (circular dep — permissions re-exports the trio   - \\
// -  below). guild + manager checks are inlined here.                                                   - \\

export interface project_resolved {
  ok          : true
  project_uuid: string
  project_name: string
  guild_id    : string
  api_key     : string
}

export interface project_unresolved {
  ok      : false
  response: ReturnType<typeof component.build_message>
}

export interface project_pick_required {
  ok      : 'pick'
  projects: Array<{ uuid: string; name: string; user_count?: number }>
  guild_id: string
  api_key : string
}

/**
 * @description "no panels bound" guidance. shown when no project can be reached from this guild.
 * @returns {ReturnType<typeof component.build_message>}
 */
function __no_panels_response(): ReturnType<typeof component.build_message> {

  return component.build_message({
    components: [
      component.container({
        accent_color: component.accent.warning,
        components  : [
          component.text('## No Panels Bound'),
          component.divider(),
          component.text('No projects are bound to this server yet. An admin must run `/set_panel` first to register a project.'),
        ],
      }),
    ],
  })

}

/**
 * @description "no managed projects" guidance. shown when the invoker lacks the manager role for
 *   every panel in this guild — they can't run management commands without ManageGuild override.
 * @returns {ReturnType<typeof component.build_message>}
 */
function __no_permission_response(): ReturnType<typeof component.build_message> {

  return component.build_message({
    components: [
      component.container({
        accent_color: component.accent.danger,
        components  : [
          component.text('## No Permission'),
          component.divider(),
          component.text('You do not hold the manager role for any panel in this server. Ask a server admin to assign one (or to run `/set_panel` if no panels exist yet).'),
        ],
      }),
    ],
  })

}

interface __account_ok {
  ok      : true
  guild_id: string
  api_key : string
}

interface __account_err {
  ok      : false
  response: ReturnType<typeof component.build_message>
}

/**
 * @description inline account check — verifies the guild is bound to a Lua Aegis account and the
 *   api_key is decryptable. duplicates `permissions.resolve_account` minus the `config` field, kept
 *   inline to avoid a circular import (permissions.ts re-exports the public resolvers below).
 * @param {ChatInputCommandInteraction} interaction
 * @returns {Promise<__account_ok | __account_err>}
 */
async function __account(interaction: ChatInputCommandInteraction): Promise<__account_ok | __account_err> {

  if (!interaction.guildId) {
    return {
      ok      : false,
      response: component.build_message({
        components: [component.container({
          accent_color: component.accent.danger,
          components  : [component.text('This command can only be used inside a server.')],
        })],
      }),
    }
  }

  const __config = await get_guild_config(interaction.guildId)
  if (!__config) {
    return {
      ok      : false,
      response: component.build_message({
        components: [component.container({
          accent_color: component.accent.warning,
          components  : [
            component.text('## Not Logged In'),
            component.divider(),
            component.text('This server is not connected to a Lua Aegis account. Run `/login api_key:<your-key>` first.'),
          ],
        })],
      }),
    }
  }

  const __api_key = await get_api_key(interaction.guildId)
  if (!__api_key) {
    return {
      ok      : false,
      response: component.build_message({
        components: [component.container({
          accent_color: component.accent.danger,
          components  : [
            component.text('## API Key Unavailable'),
            component.divider(),
            component.text('Could not decrypt the stored API key. The bot\'s `BOT_API_KEY_SECRET` may have changed — re-run `/login api_key:<your-key>` to refresh.'),
          ],
        })],
      }),
    }
  }

  return { ok: true, guild_id: interaction.guildId, api_key: __api_key }

}

/**
 * @description ManageGuild permission check, inline to avoid circular import.
 * @param {ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction | StringSelectMenuInteraction | AutocompleteInteraction} interaction
 * @returns {boolean}
 */
function __has_manage_guild(

  interaction: ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction | StringSelectMenuInteraction | AutocompleteInteraction,

): boolean {

  const member = interaction.member as GuildMember | null
  const perms  = member?.permissions as { has?: (p: bigint) => boolean } | undefined
  return !!perms?.has?.(PermissionFlagsBits.ManageGuild)

}

/**
 * @description does the invoker hold the manager_role of at least one of these panels? returns true
 *   when they have ManageGuild (admin override). project filter happens upstream — this is the
 *   per-project gate.
 * @param {ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction | StringSelectMenuInteraction | AutocompleteInteraction} interaction
 * @param {bot_guild_panel[]} panels - panels for ONE project (see panels_for_project)
 * @returns {boolean}
 */
function __holds_any_manager_role(

  interaction: ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction | StringSelectMenuInteraction | AutocompleteInteraction,
  panels     : bot_guild_panel[],

): boolean {

  if (__has_manage_guild(interaction)) return true
  const member = interaction.member as GuildMember | null
  const __cache = member?.roles?.cache
  if (!__cache) return false
  for (const __p of panels) {
    if (__p.manager_role_id && __cache.has(__p.manager_role_id)) return true
  }
  return false

}

/**
 * @description compute the set of projects this guild + invoker can reach. dedupes panels by
 *   project_uuid, intersects with me_projects, then drops projects where the invoker holds no
 *   manager_role (unless they have ManageGuild).
 * @param {ChatInputCommandInteraction | AutocompleteInteraction} interaction
 * @param {string} guild_id
 * @param {string} api_key
 * @returns {Promise<Array<{ uuid: string; name: string }>>}
 */
async function __reachable_projects(

  interaction: ChatInputCommandInteraction | AutocompleteInteraction,
  guild_id   : string,
  api_key    : string,

): Promise<Array<{ uuid: string; name: string; user_count?: number }>> {

  const __panels        = await panels_list_for_guild(guild_id).catch(() => [] as bot_guild_panel[])
  const __projects_data = await aegis.me_projects(api_key).catch(() => null)
  // - keep both display name and user_count (when surfaced by me_projects) for the picker's option   -\\
  // -  descriptions ("Total users: N, Project id: ...").                                              -\\
  const __account_meta  = new Map(
    (__projects_data?.projects ?? []).map(p => [
      p.uuid,
      { name: p.name || 'Untitled Project', user_count: p.user_count },
    ]),
  )

  // - group panels by project_uuid (multiple panels may target the same project) -\\
  const __by_project = new Map<string, bot_guild_panel[]>()
  for (const __p of __panels) {
    if (!__p.project_uuid) continue
    if (!__account_meta.has(__p.project_uuid)) continue       // - account no longer owns this project — skip -\\
    const __list = __by_project.get(__p.project_uuid) ?? []
    __list.push(__p)
    __by_project.set(__p.project_uuid, __list)
  }

  const __admin = __has_manage_guild(interaction)

  const __out: Array<{ uuid: string; name: string; user_count?: number }> = []
  for (const [uuid, panels] of __by_project) {
    if (!__admin && !__holds_any_manager_role(interaction, panels)) continue
    const __meta = __account_meta.get(uuid)
    __out.push({
      uuid,
      name      : __meta?.name ?? 'Untitled Project',
      user_count: __meta?.user_count,
    })
  }

  return __out

}

/**
 * @description top-level resolver for slash commands. yields the project context (api_key + project
 *   uuid/name) or signals that the caller should render the picker dropdown. project list is
 *   filtered to panel-bound + manager-role-reachable projects.
 * @param {ChatInputCommandInteraction} interaction
 * @returns {Promise<project_resolved | project_unresolved | project_pick_required>}
 */
export async function resolve_project_or_pick(

  interaction: ChatInputCommandInteraction,

): Promise<project_resolved | project_unresolved | project_pick_required> {

  const acct = await __account(interaction)
  if (!acct.ok) return acct

  // - distinguish "no panels exist at all" (admin guidance: run /set_panel) from "panels exist but   -\\
  // -  invoker can't manage any" (member guidance: ask admin for the role).                           -\\
  const __any_panels = (await panels_list_for_guild(acct.guild_id).catch(() => [])).length > 0
  if (!__any_panels) {
    return { ok: false, response: __no_panels_response() }
  }

  const __reachable = await __reachable_projects(interaction, acct.guild_id, acct.api_key)

  if (__reachable.length === 0) {
    return { ok: false, response: __no_permission_response() }
  }

  if (__reachable.length === 1) {
    const __p = __reachable[0]
    return {
      ok          : true,
      project_uuid: __p.uuid,
      project_name: __p.name,
      guild_id    : acct.guild_id,
      api_key     : acct.api_key,
    }
  }

  return {
    ok      : 'pick',
    projects: __reachable,
    guild_id: acct.guild_id,
    api_key : acct.api_key,
  }

}

export interface project_button_resolved {
  ok          : true
  project_uuid: string
  project_name: string
  guild_id    : string
  api_key     : string
}

export interface project_button_unresolved {
  ok    : false
  reply : ReturnType<typeof component.build_message>
}

/**
 * @description button/modal/select resolver — confirms the project_uuid is bound to a panel in this
 *   guild, the invoker can manage at least one of those panels, and the account still owns the
 *   project. used by the project_pick dispatcher (defense in depth) + per-session button handlers.
 * @param {ButtonInteraction | ModalSubmitInteraction | StringSelectMenuInteraction} interaction
 * @param {string} project_uuid
 * @returns {Promise<project_button_resolved | project_button_unresolved>}
 */
export async function resolve_project_for_button(

  interaction : ButtonInteraction | ModalSubmitInteraction | StringSelectMenuInteraction,
  project_uuid: string,

): Promise<project_button_resolved | project_button_unresolved> {

  if (!interaction.guildId) {
    return {
      ok   : false,
      reply: component.build_message({
        components: [component.container({
          accent_color: component.accent.danger,
          components  : [component.text('This action only works inside a server.')],
        })],
      }),
    }
  }

  const api_key = await get_api_key(interaction.guildId).catch(() => null)
  if (!api_key) {
    return {
      ok   : false,
      reply: component.build_message({
        components: [component.container({
          accent_color: component.accent.warning,
          components  : [component.text('Bot is currently disconnected from this server\'s account. Ask a server admin to run `/login`.')],
        })],
      }),
    }
  }

  // - panel-bound check: project must have at least one panel in this guild. -\\
  const __panels = (await panels_list_for_guild(interaction.guildId).catch(() => []))
                   .filter(p => p.project_uuid === project_uuid)
  if (__panels.length === 0) {
    return {
      ok   : false,
      reply: component.build_message({
        components: [component.container({
          accent_color: component.accent.warning,
          components  : [component.text('That project is no longer bound to a panel in this server. Ask an admin to re-run `/set_panel`.')],
        })],
      }),
    }
  }

  // - manager-role gate: invoker must hold ≥1 panel's manager_role (or have ManageGuild). -\\
  if (!__holds_any_manager_role(interaction, __panels)) {
    return {
      ok   : false,
      reply: component.build_message({
        components: [component.container({
          accent_color: component.accent.danger,
          components  : [component.text('You do not hold the manager role for this project.')],
        })],
      }),
    }
  }

  const __projects_data = await aegis.me_projects(api_key).catch(() => null)
  const __match         = __projects_data?.projects.find(p => p.uuid === project_uuid)
  if (!__match) {
    return {
      ok   : false,
      reply: component.build_message({
        components: [component.container({
          accent_color: component.accent.warning,
          components  : [component.text('That project is no longer on this account. Re-run the slash command.')],
        })],
      }),
    }
  }

  return {
    ok          : true,
    project_uuid,
    project_name: __match.name || 'Untitled Project',
    guild_id    : interaction.guildId,
    api_key,
  }

}

export interface project_silent_resolved {
  ok          : true
  project_uuid: string
  project_name: string
  guild_id    : string
  api_key     : string
}

/**
 * @description side-effect-free single-project resolver for autocomplete handlers. returns the only
 *   project the invoker can reach (panel-bound + manager-role) — null otherwise. autocomplete
 *   callers can only return suggestion arrays, so multi-project + no-permission paths squash to
 *   null and the suggestion list comes back empty.
 * @param {ChatInputCommandInteraction | AutocompleteInteraction} interaction
 * @returns {Promise<project_silent_resolved | null>}
 */
export async function resolve_project_silent(

  interaction: ChatInputCommandInteraction | AutocompleteInteraction,

): Promise<project_silent_resolved | null> {

  if (!interaction.guildId) return null

  const __api_key = await get_api_key(interaction.guildId).catch(() => null)
  if (!__api_key) return null

  const __reachable = await __reachable_projects(interaction, interaction.guildId, __api_key)
  if (__reachable.length !== 1) return null

  const __p = __reachable[0]
  return {
    ok          : true,
    project_uuid: __p.uuid,
    project_name: __p.name,
    guild_id    : interaction.guildId,
    api_key     : __api_key,
  }

}
