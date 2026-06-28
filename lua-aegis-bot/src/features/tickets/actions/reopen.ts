import { ButtonInteraction, Client, MessageFlags }    from 'discord.js'
import { component, theme }                            from '@utils'
import { ticket_type }                                 from '@bot/features/tickets/ticket.config'
import * as msgs                                       from '@bot/features/tickets/ticket.messages'
import { register_ticket, reconstruct_meta }           from '@bot/features/tickets/state'
import { ensure_staff }                                from '@bot/features/tickets/_gate'
import { ephemeral, fail }                             from '@bot/features/tickets/_reply'

/**
 * @description reopen a closed ticket: unarchive + unlock, re-cache it, drop the close notice.
 *   staff/admin only.
 * @param {ButtonInteraction} interaction
 * @param {ticket_type} _type
 * @param {Client} client
 * @returns {Promise<void>}
 */
export async function reopen_ticket(interaction: ButtonInteraction, _type: ticket_type, client: Client): Promise<void> {

  try {

    const thread = interaction.channel
    if (!interaction.guild || !thread || !thread.isThread()) return

    // - defer first so the staff member-fetch can't blow the 3s ack window - \\
    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    if (!await ensure_staff(interaction, 'Only staff can reopen tickets.')) return

    await thread.setArchived(false).catch(() => {})
    await thread.setLocked(false).catch(() => {})

    // - re-cache from the pinned welcome - \\
    const meta = await reconstruct_meta(thread).catch(() => null)
    if (meta) register_ticket(meta)

    // - remove the close message that carried this button - \\
    await interaction.message.delete().catch(() => {})
    await thread.send(msgs.build_notice(`Ticket reopened by <@${interaction.user.id}>.`, theme.ok)).catch(() => {})

    await ephemeral(interaction, component.build_message({
      components: [component.container([component.text('Ticket reopened.')], { accent_color: theme.ok })],
    }))

  } catch (err) {
    await fail(interaction, client, 'Failed to Reopen Ticket', err)
  }

}
