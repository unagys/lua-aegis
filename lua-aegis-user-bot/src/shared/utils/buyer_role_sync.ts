import { RepliableInteraction }                          from 'discord.js'
import { panels_for_project, type bot_guild_panel }       from '@managers/guild_panels.manager'
import * as error                                         from './error'

// - shared buyer-role sync for the "Auto Add/Delete Role" panel toggle. whitelist → grant the buyer    - \\
// -  role, unwhitelist → remove it. only panels with auto_role_sync ON participate. mirrors the         - \\
// -  best-effort strip pattern from /blacklist: per-role pcall-style catch so a half-success still      - \\
// -  finishes the rest, and a target who left the guild is skipped silently.                            - \\

type sync_action = 'add' | 'remove'

/**
 * @description grant or remove every distinct buyer role (across this project's auto-sync panels) on the
 *   given Discord user(s). no-op when the guild context is missing, no panel has the toggle on, or no
 *   buyer role is configured. failures per role are logged via debug_err and never thrown.
 * @param {RepliableInteraction} interaction — guild-scoped interaction (source of guild + members)
 * @param {string} project_uuid — project the whitelist action targeted
 * @param {string | string[]} user_ids — Discord user id(s) to sync
 * @param {sync_action} action — 'add' on whitelist, 'remove' on unwhitelist
 * @param {{ panels?: bot_guild_panel[] }} opts — pass already-fetched panels to skip a re-query
 * @returns {Promise<void>}
 */
export async function sync_buyer_roles(

  interaction : RepliableInteraction,
  project_uuid: string,
  user_ids    : string | string[],
  action      : sync_action,
  opts        : { panels?: bot_guild_panel[] } = {},

): Promise<void> {

  if (!interaction.guild || !interaction.guildId) return

  const __panels = opts.panels ?? await panels_for_project(interaction.guildId, project_uuid).catch(() => [])

  // - only panels with the toggle ON drive auto-sync; dedupe their buyer roles. - \\
  const __role_ids = Array.from(new Set(
    __panels
      .filter(p => p.auto_role_sync && typeof p.buyer_role_id === 'string' && p.buyer_role_id.length > 0)
      .map(p => p.buyer_role_id as string),
  ))
  if (__role_ids.length === 0) return

  const __targets = Array.isArray(user_ids) ? user_ids : [user_ids]
  const __reason  = action === 'add'
    ? 'lua-aegis: auto-grant buyer role on whitelist'
    : 'lua-aegis: auto-remove buyer role on unwhitelist'

  for (const __uid of __targets) {
    const __member = await interaction.guild.members.fetch(__uid).catch(() => null)
    if (!__member) continue

    for (const __role_id of __role_ids) {
      const __has = __member.roles.cache.has(__role_id)
      try {
        if (action === 'add'    && !__has) await __member.roles.add(__role_id, __reason)
        if (action === 'remove' &&  __has) await __member.roles.remove(__role_id, __reason)
      } catch (e) {
        error.debug_err('BUYER_ROLE_SYNC', e)
      }
    }
  }

}
