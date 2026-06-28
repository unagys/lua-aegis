import { ButtonInteraction, Client, MessageFlags }    from 'discord.js'
import { component, theme }                            from '@utils'
import { ticket_type, ticket_settings }                from '@bot/features/tickets/ticket.config'
import * as msgs                                       from '@bot/features/tickets/ticket.messages'
import { update_ticket }                               from '@bot/features/tickets/state'
import { ensure_staff }                                from '@bot/features/tickets/_gate'
import { ephemeral, fail }                             from '@bot/features/tickets/_reply'

/**
 * @description claim a ticket: record the staff member, announce in-thread, refresh the log message.
 *   staff/admin only.
 * @param {ButtonInteraction} interaction
 * @param {ticket_type} type
 * @param {Client} client
 * @returns {Promise<void>}
 */
export async function claim_ticket(interaction: ButtonInteraction, type: ticket_type, client: Client): Promise<void> {

  try {

    // - defer first so the staff member-fetch can't blow the 3s ack window - \\
    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    if (!await ensure_staff(interaction, 'Only staff can claim tickets.')) return

    const thread_id = interaction.channelId
    const updated   = update_ticket(thread_id, { claimed_by: interaction.user.id })

    // - public announcement in the thread - \\
    const channel = interaction.channel
    if (channel && 'send' in channel) {
      await channel.send(msgs.build_notice(`<@${interaction.user.id}> has claimed this ticket.`, theme.ok)).catch(() => {})
    }

    // - refresh the log message (best-effort; lost after a restart) - \\
    if (updated?.log_message_id && ticket_settings.log_channel_id) {
      const log_ch = await client.channels.fetch(ticket_settings.log_channel_id).catch(() => null)
      if (log_ch && 'messages' in log_ch) {
        const log_msg = await log_ch.messages.fetch(updated.log_message_id).catch(() => null)
        if (log_msg) await log_msg.edit(msgs.build_log_opened(updated, thread_id)).catch(() => {})
      }
    }

    await ephemeral(interaction, component.build_message({
      components: [component.container([component.text('You have claimed this ticket.')], { accent_color: theme.ok })],
    }))

  } catch (err) {
    await fail(interaction, client, 'Failed to Claim Ticket', err)
  }

}
