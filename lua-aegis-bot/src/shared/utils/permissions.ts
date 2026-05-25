import { ChatInputCommandInteraction,
         GuildMember,
         MessageFlags,
         PermissionFlagsBits }     from 'discord.js'
import * as component               from '@utils/components'
import { theme }                    from '@utils/theme'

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
 * @description gate an admin command on Administrator. if the invoker lacks it, replies with an
 *   ephemeral denial and returns false so the caller can early-exit. call this BEFORE the handler
 *   dispatches (i.e. before any deferReply) — handlers defer themselves and would error on a
 *   double-defer.
 * @param {ChatInputCommandInteraction} interaction
 * @param {string} command_label - e.g. "/key generate" for the message body
 * @returns {Promise<boolean>}
 */
export async function require_admin(

  interaction  : ChatInputCommandInteraction,
  command_label: string,

): Promise<boolean> {

  if (has_administrator(interaction)) return true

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
