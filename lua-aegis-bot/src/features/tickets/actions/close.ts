import { ButtonInteraction, ModalSubmitInteraction, AttachmentBuilder, Client, MessageFlags } from 'discord.js'
import { component, theme, is_staff }                  from '@utils'
import { ticket_type, ticket_meta, ticket_settings }   from '@bot/features/tickets/ticket.config'
import * as msgs                                       from '@bot/features/tickets/ticket.messages'
import { get_ticket, unregister_ticket, reconstruct_meta } from '@bot/features/tickets/state'
import { build_transcript_html }                       from '@bot/features/tickets/transcript'
import { ephemeral, fail }                             from '@bot/features/tickets/_reply'

/**
 * @description close a ticket: transcript → closed-log + owner DM → in-thread close notice → lock +
 *   archive. owner or staff may close.
 * @param {ButtonInteraction | ModalSubmitInteraction} interaction
 * @param {ticket_type} type
 * @param {string | undefined} reason
 * @param {Client} client
 * @returns {Promise<void>}
 */
export async function close_ticket(
  interaction: ButtonInteraction | ModalSubmitInteraction,
  type       : ticket_type,
  reason     : string | undefined,
  client     : Client,
): Promise<void> {

  try {

    const thread = interaction.channel
    if (!interaction.guild || !thread || !thread.isThread()) return

    // - defer first so the gate's member-fetch can't blow the 3s ack window - \\
    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    // - owner or staff gate (cache miss → reconstruct so the owner still passes after a restart) - \\
    const meta: ticket_meta = get_ticket(thread.id)
      ?? await reconstruct_meta(thread)
      ?? { type, thread_id: thread.id, owner_id: '', open_time: Math.floor((thread.createdTimestamp ?? Date.now()) / 1000) }

    const member   = await interaction.guild.members.fetch(interaction.user.id)
    const is_owner = !!meta.owner_id && meta.owner_id === interaction.user.id
    if (!is_owner && !is_staff(member, ticket_settings.staff_role_id)) {
      await ephemeral(interaction, component.build_message({
        components: [component.container([component.text('Only the ticket owner or staff can close this ticket.')], { accent_color: theme.err })],
      }))
      return
    }

    const closed_by = interaction.user.id

    // - transcript (gated behind the MessageContent intent). encode once, reused for log + DM. - \\
    const html             = ticket_settings.transcripts ? await build_transcript_html(thread, meta) : null
    const buffer           = html ? Buffer.from(html, 'utf-8') : null
    const transcript_name  = `transcript-${thread.id}.html`
    const transcript_ref   = buffer ? transcript_name : undefined
    const transcript_files = (): AttachmentBuilder[] =>
      buffer ? [new AttachmentBuilder(buffer, { name: transcript_name })] : []

    // - closed-log notice + transcript file - \\
    if (ticket_settings.closed_log_channel_id) {
      const log_ch = await client.channels.fetch(ticket_settings.closed_log_channel_id).catch(() => null)
      if (log_ch && log_ch.isTextBased() && 'send' in log_ch) {
        await log_ch.send({
          ...msgs.build_closed_log(meta, closed_by, reason, ticket_settings.transcripts ? !!html : undefined, transcript_ref),
          files: transcript_files(),
        }).catch(() => {})
      }
    }

    // - DM the owner with their copy - \\
    if (meta.owner_id) {
      try {
        const owner = await client.users.fetch(meta.owner_id)
        const dm    = await owner.createDM()
        await dm.send({
          ...msgs.build_dm_closed(meta, closed_by, reason, transcript_ref),
          files: transcript_files(),
        })
      } catch {
        // - owner DMs closed — non-fatal - \\
      }
    }

    // - in-thread close notice (before archiving) - \\
    await thread.send(msgs.build_close_thread(type, closed_by, reason)).catch(() => {})

    // - confirm to the closer BEFORE locking/archiving the thread - \\
    await ephemeral(interaction, component.build_message({
      components: [component.container([component.text('Ticket closed.')], { accent_color: theme.ok })],
    }))

    // - drop from cache + delete the open-log message - \\
    unregister_ticket(thread.id)
    if (meta.log_message_id && ticket_settings.log_channel_id) {
      const log_ch = await client.channels.fetch(ticket_settings.log_channel_id).catch(() => null)
      if (log_ch && 'messages' in log_ch) {
        const log_msg = await log_ch.messages.fetch(meta.log_message_id).catch(() => null)
        await log_msg?.delete().catch(() => {})
      }
    }

    // - lock + archive - \\
    await thread.setLocked(true).catch(() => {})
    await thread.setArchived(true).catch(() => {})

  } catch (err) {
    await fail(interaction, client, 'Failed to Close Ticket', err)
  }

}
