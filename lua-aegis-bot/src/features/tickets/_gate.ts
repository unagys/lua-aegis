import { ButtonInteraction }       from 'discord.js'
import { component, theme, is_staff } from '@utils'
import { ticket_settings }           from '@bot/features/tickets/ticket.config'
import { ephemeral }                 from '@bot/features/tickets/_reply'

// - shared staff/admin gate for in-ticket buttons (claim / join / reopen). owner-or-staff actions    - \\
// - (close, add member) keep their own check since they also accept the ticket owner.                  - \\

/**
 * @description gate an action on staff/admin. on denial, sends an ephemeral notice and returns false.
 *   call inside the action's try block, before deferReply.
 * @param {ButtonInteraction} interaction
 * @param {string} deny - user-facing denial message
 * @returns {Promise<boolean>}
 */
export async function ensure_staff(interaction: ButtonInteraction, deny: string): Promise<boolean> {

  if (!interaction.guild) return false

  const member = await interaction.guild.members.fetch(interaction.user.id)
  if (is_staff(member, ticket_settings.staff_role_id)) return true

  await ephemeral(interaction, component.build_message({
    components: [component.container([component.text(deny)], { accent_color: theme.err })],
  }))
  return false

}
