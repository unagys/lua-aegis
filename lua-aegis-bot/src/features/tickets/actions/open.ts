import { ModalSubmitInteraction, ChannelType, TextChannel, Client, MessageFlags } from 'discord.js'
import { component, theme }                                from '@utils'
import { ticket_type, ticket_meta, get_ticket_config, ticket_settings } from '@bot/features/tickets/ticket.config'
import * as msgs                                           from '@bot/features/tickets/ticket.messages'
import { register_ticket, update_ticket, user_open_thread } from '@bot/features/tickets/state'
import { neutralize_mentions }                             from '@bot/features/tickets/_text'
import { ephemeral, fail }                                 from '@bot/features/tickets/_reply'

/**
 * @description sanitize a username into a thread-name-safe slug
 * @param {string} username
 * @param {string} fallback
 * @returns {string}
 */
function __slug(username: string, fallback: string): string {

  const slug = username.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 80)
  return slug || fallback

}

/**
 * @description open a ticket from a submitted modal: create a private thread, post + pin the welcome,
 *   log it, DM the owner. enforces one open ticket per user per type.
 * @param {ModalSubmitInteraction} interaction
 * @param {ticket_type} type
 * @param {string | undefined} reason - support reason value, undefined for purchase
 * @param {Client} client
 * @returns {Promise<void>}
 */
export async function open_ticket(
  interaction: ModalSubmitInteraction,
  type       : ticket_type,
  reason     : string | undefined,
  client     : Client,
): Promise<void> {

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  try {

    const owner_id = interaction.user.id
    const c        = get_ticket_config(type)

    // - one open ticket per user per type - \\
    const existing = user_open_thread(type, owner_id)
    if (existing) {
      await ephemeral(interaction, component.build_message({
        components: [
          component.container([component.text([
            '## You already have an open ticket',
            `Please use your existing ${c.label} ticket: <#${existing}>`,
          ])], { accent_color: theme.warn }),
        ],
      }))
      return
    }

    const parent = interaction.channel
    if (!parent || parent.type !== ChannelType.GuildText) {
      await ephemeral(interaction, component.build_message({
        components: [
          component.container([component.text('This panel must live in a standard text channel.')], { accent_color: theme.err }),
        ],
      }))
      return
    }

    const raw_details = interaction.fields.getTextInputValue('ticket_details')?.trim()
    const details     = raw_details ? neutralize_mentions(raw_details) : undefined

    // - create the private thread under the panel channel - \\
    const thread = await (parent as TextChannel).threads.create({
      name               : `${c.thread_prefix}-${__slug(interaction.user.username, owner_id)}`,
      type               : ChannelType.PrivateThread,
      autoArchiveDuration: 10080,
      invitable          : false,
      reason             : `ticket opened by ${interaction.user.tag}`,
    })

    await thread.members.add(owner_id).catch(() => {})

    const meta: ticket_meta = {
      type,
      thread_id: thread.id,
      owner_id,
      open_time: Math.floor(Date.now() / 1000),
      reason,
      details,
    }
    register_ticket(meta)

    // - welcome (pinned so it survives restart-time reconstruction) - \\
    const welcome = await thread.send(msgs.build_welcome(meta))
    await welcome.pin().catch(() => {})

    // - staff log + Join button - \\
    if (ticket_settings.log_channel_id) {
      const log_ch = await client.channels.fetch(ticket_settings.log_channel_id).catch(() => null)
      if (log_ch && log_ch.isTextBased() && 'send' in log_ch) {
        const log_msg = await log_ch.send(msgs.build_log_opened(meta, thread.id)).catch(() => null)
        if (log_msg) update_ticket(thread.id, { log_message_id: log_msg.id })
      }
    }

    // - DM the owner - \\
    const thread_url = `https://discord.com/channels/${thread.guildId}/${thread.id}`
    try {
      const dm = await interaction.user.createDM()
      await dm.send(msgs.build_dm_opened(meta, thread_url))
    } catch {
      // - owner has DMs closed — non-fatal - \\
    }

    await ephemeral(interaction, component.build_message({
      components: [
        component.container([component.text([
          `## ${c.label} Ticket Created`,
          `Your ticket is ready: <#${thread.id}>`,
        ])], { accent_color: theme.ok }),
      ],
    }))

  } catch (err) {
    await fail(interaction, client, 'Failed to Open Ticket', err)
  }

}
