import {
  ChatInputCommandInteraction,
  ButtonInteraction,
  ModalSubmitInteraction,
  StringSelectMenuInteraction,
  GuildMember,
  PermissionFlagsBits,
} from 'discord.js'
import { get_guild_config, get_api_key, bot_guild_config }       from '@managers/guild_config.manager'
import { panels_for_project }                                      from '@managers/guild_panels.manager'
import * as component                                              from '@utils/components'

// - permission + state-resolution helpers for command/button/modal handlers.                          - \\
// - project resolution lives in project_resolver.ts (me_projects-backed). this file owns ManageGuild   - \\
// -  / role checks + the per-guild account binding lookup.                                              - \\
// - resolve_project_or_pick / resolve_project_for_button / resolve_project_silent are re-exported below - \\
// -  so existing `import … from '@utils/permissions'` call sites keep compiling without churn.           - \\

type any_interaction =
  | ChatInputCommandInteraction
  | ButtonInteraction
  | ModalSubmitInteraction
  | StringSelectMenuInteraction

// !!! GENERIC PERMISSION CHECKS !!! \\

/**
 * @description require Discord Administrator permission. used by /login, /logout, /set_panel,
 *   /set_modlogs, /delete_panel. higher bar than ManageGuild because these commands change the
 *   guild's binding to the lua-aegis account (login key handling, modlog routing, panel install)
 *   — moderator-tier (ManageGuild alone) is intentionally insufficient.
 * @param {any_interaction} interaction
 * @returns {boolean}
 */
export function has_administrator(interaction: any_interaction): boolean {

  const member = interaction.member as GuildMember | null
  const perms  = member?.permissions as { has?: (p: bigint) => boolean } | undefined
  return !!perms?.has?.(PermissionFlagsBits.Administrator)

}

/**
 * @description allow if user has Administrator OR holds the configured manager_role_id. retained for
 *   panel-management commands (/set_panel et al) that still gate on a per-panel role.
 * @param {any_interaction} interaction
 * @param {string | null}   manager_role_id
 * @returns {boolean}
 */
export function is_manager(

  interaction    : any_interaction,
  manager_role_id: string | null,

): boolean {

  if (has_administrator(interaction)) return true
  if (!manager_role_id) return false
  const member = interaction.member as GuildMember | null
  return member?.roles?.cache?.has(manager_role_id) ?? false

}

/**
 * @description allow if user has Administrator OR holds the manager_role_id from at least one panel
 *   in this guild bound to the given project. project-centric gate used by every management slash
 *   command (/whitelist, /view_session, etc.) — multiple panels can target the same project, and
 *   ANY of those panels' manager_role_ids is sufficient.
 * @param {any_interaction} interaction
 * @param {string}          guild_id
 * @param {string}          project_uuid
 * @returns {Promise<boolean>}
 */
export async function is_manager_for_project(

  interaction : any_interaction,
  guild_id    : string,
  project_uuid: string,

): Promise<boolean> {

  if (has_administrator(interaction)) return true

  const __panels = await panels_for_project(guild_id, project_uuid).catch(() => [])
  if (__panels.length === 0) return false

  const member = interaction.member as GuildMember | null
  const __cache = member?.roles?.cache
  if (!__cache) return false

  for (const __p of __panels) {
    if (__p.manager_role_id && __cache.has(__p.manager_role_id)) return true
  }
  return false

}

// !!! ACCOUNT RESOLUTION (login state) !!! \\

export interface account_resolved {
  ok       : true
  guild_id : string
  api_key  : string
  config   : bot_guild_config
}

export interface account_unresolved {
  ok       : false
  response : ReturnType<typeof component.build_message>
}

/**
 * @description verify a guild is logged in + the api_key is cached in this process.
 *   command handlers spread the response into editReply on `ok:false`.
 * @param {any_interaction} interaction
 * @returns {Promise<account_resolved | account_unresolved>}
 */
export async function resolve_account(interaction: any_interaction): Promise<account_resolved | account_unresolved> {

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

  return { ok: true, guild_id: interaction.guildId, api_key: __api_key, config: __config }

}

// !!! PROJECT RESOLUTION (re-exported from project_resolver for back-compat) !!! \\

export {
  resolve_project_or_pick,
  resolve_project_for_button,
  resolve_project_silent,
} from '@utils/project_resolver'

export type {
  project_resolved,
  project_unresolved,
  project_pick_required,
  project_button_resolved,
  project_button_unresolved,
  project_silent_resolved,
} from '@utils/project_resolver'
