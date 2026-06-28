import { ChatInputCommandInteraction,
         GuildMember,
         MessageFlags,
         PermissionFlagsBits }     from 'discord.js'
import * as component               from '@utils/components'
import { theme }                    from '@utils/theme'
import { cfg }                      from '@startup/config'

// - server-side permission gate. .setDefaultMemberPermissions(Administrator) on the slash schema is   - \\
// - only a Discord UI hint — guild admins can override it per-command via Server Settings →           - \\
// - Integrations → bot → Permissions. without this runtime check, an admin who delegates the         - \\
// - `/key`, `/invite`, or `/account` command to a moderator role lets that moderator generate keys,   - \\
// - suspend customer accounts, etc. that hint+runtime-check pairing is the standard pattern.          - \\

/**
 * @description true when the invoker has Administrator on the current guild.
 * @param {ChatInputCommandInteraction} interaction
 * @returns {boolean}
 */
export function has_administrator(interaction: ChatInputCommandInteraction): boolean {

  const member = interaction.member as GuildMember | null
  const perms  = member?.permissions as { has?: (p: bigint) => boolean } | undefined
  return !!perms?.has?.(PermissionFlagsBits.Administrator)

}

/**
 * @description true when the invoker is an Administrator in the central staff guild
 *   (cfg.support_guild_id). lets staff run admin commands in any guild the bot serves, even where
 *   they hold no local admin role. fetches the guild + member fresh (no cache, per bot convention)
 *   and fails closed — returns false if support gating is off, the bot isn't in the staff guild, or
 *   the invoker isn't a member there.
 * @param {ChatInputCommandInteraction} interaction
 * @returns {Promise<boolean>}
 */
export async function is_support_guild_admin(

  interaction: ChatInputCommandInteraction,

): Promise<boolean> {

  const guild_id = cfg.support_guild_id
  if (!guild_id) return false

  try {
    const guild  = await interaction.client.guilds.fetch(guild_id)
    const member = await guild.members.fetch(interaction.user.id)
    return member.permissions.has(PermissionFlagsBits.Administrator)
  } catch {
    return false
  }

}

/**
 * @description gate an admin command on Administrator. grants when the invoker is an Administrator
 *   in the current guild OR in the central staff guild (cross-guild access). if neither holds,
 *   replies with an ephemeral denial and returns false so the caller can early-exit. call this
 *   BEFORE the handler dispatches (i.e. before any deferReply) — handlers defer themselves and
 *   would error on a double-defer.
 * @param {ChatInputCommandInteraction} interaction
 * @param {string} command_label - e.g. "/key generate" for the message body
 * @returns {Promise<boolean>}
 */
export async function require_admin(

  interaction  : ChatInputCommandInteraction,
  command_label: string,

): Promise<boolean> {

  if (has_administrator(interaction))            return true
  if (await is_support_guild_admin(interaction)) return true

  await interaction.reply({
    ...component.build_message({
      components: [
        component.container([component.text([
          '## Permission Denied',
          `You need the **Administrator** permission to run \`${command_label}\`.`,
        ])], { accent_color: theme.err }),
      ],
    }),
    flags: MessageFlags.Ephemeral,
  })
  return false

}

/**
 * @description true when the member is staff: Administrator always counts, otherwise they must hold
 *   the configured staff role. pass a FRESHLY-fetched member (await guild.members.fetch(id)) so the
 *   role set is current — `.roles.cache` is the only discord.js API to test a single role, and it is
 *   authoritative right after a fetch.
 * @param {GuildMember} member
 * @param {string} staff_role_id - empty string disables the role path (admins still pass)
 * @returns {boolean}
 */
export function is_staff(member: GuildMember, staff_role_id: string): boolean {

  if (member.permissions.has(PermissionFlagsBits.Administrator)) return true
  return staff_role_id ? member.roles.cache.has(staff_role_id) : false

}
