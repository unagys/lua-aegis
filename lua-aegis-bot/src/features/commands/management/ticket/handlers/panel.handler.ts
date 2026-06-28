import { ChatInputCommandInteraction, ChannelType, TextChannel, MessageFlags } from 'discord.js'
import { component, theme, edit_panel, reply_error } from '@utils'
import { ticket_type, get_ticket_config }            from '@bot/features/tickets/ticket.config'
import { build_panel }                                from '@bot/features/tickets/ticket.messages'

/**
 * @description /ticket-panel <type> — post a ticket panel into the current text channel
 * @param {ChatInputCommandInteraction} interaction
 * @param {ticket_type} type
 * @returns {Promise<void>}
 */
export async function handle_panel(interaction: ChatInputCommandInteraction, type: ticket_type): Promise<void> {

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  try {

    const channel = interaction.channel
    if (!channel || channel.type !== ChannelType.GuildText) {
      await edit_panel(interaction, component.build_message({
        components: [
          component.container([component.text('Run this in a standard text channel — panels create private threads there.')], { accent_color: theme.err }),
        ],
      }))
      return
    }

    await (channel as TextChannel).send(build_panel(type))

    await edit_panel(interaction, component.build_message({
      components: [
        component.container([component.text([
          `## ${get_ticket_config(type).label} Panel Posted`,
          'Members can now open tickets from this channel.',
        ])], { accent_color: theme.ok }),
      ],
    }))

  } catch (err) {
    await reply_error(interaction, 'Failed to Post Ticket Panel', err)
  }

}
