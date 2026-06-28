import { ButtonInteraction, Client, MessageFlags }    from 'discord.js'
import { component, theme }                            from '@utils'
import { ticket_type }                                 from '@bot/features/tickets/ticket.config'
import * as msgs                                       from '@bot/features/tickets/ticket.messages'
import { ensure_staff }                                from '@bot/features/tickets/_gate'
import { ephemeral, fail }                             from '@bot/features/tickets/_reply'

/**
 * @description staff join a ticket from the log channel's Join button. adds them to the thread.
 *   staff/admin only.
 * @param {ButtonInteraction} interaction
 * @param {ticket_type} _type
 * @param {string} thread_id
 * @param {Client} client
 * @returns {Promise<void>}
 */
export async function join_ticket(interaction: ButtonInteraction, _type: ticket_type, thread_id: string, client: Client): Promise<void> {

  try {

    // - defer first so the staff member-fetch can't blow the 3s ack window - \\
    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    if (!await ensure_staff(interaction, 'Only staff can join tickets.')) return

    const thread = await client.channels.fetch(thread_id).catch(() => null)
    if (!thread || !thread.isThread()) {
      await ephemeral(interaction, component.build_message({
        components: [component.container([component.text('This ticket no longer exists.')], { accent_color: theme.err })],
      }))
      return
    }

    await thread.members.add(interaction.user.id).catch(() => {})
    await thread.send(msgs.build_notice(`<@${interaction.user.id}> joined the ticket.`, theme.info)).catch(() => {})

    await ephemeral(interaction, component.build_message({
      components: [component.container([component.text('You joined the ticket.')], { accent_color: theme.ok })],
    }))

  } catch (err) {
    await fail(interaction, client, 'Failed to Join Ticket', err)
  }

}
