import { ChatInputCommandInteraction, MessageFlags } from 'discord.js'
import { component, theme, edit_panel, reply_error }  from '@utils'
import * as aegis                                     from '@integrations/api/aegis.api'

/**
 * @description /account ban — suspend a customer account (blocks API key + dashboard login)
 * @param {ChatInputCommandInteraction} interaction
 * @returns {Promise<void>}
 */
export async function handle_ban(interaction: ChatInputCommandInteraction): Promise<void> {

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const target = interaction.options.getUser('user', true)
  const reason = interaction.options.getString('reason') ?? undefined

  try {

    await aegis.api_account_ban({ discord_id: target.id, reason })

    await edit_panel(interaction, component.build_message({
      components: [
        component.container([
          component.text([
            '## Account Suspended',
            `- User: <@${target.id}>`,
            `- Reason: \`${reason || 'none given'}\``,
            '- Their access and dashboard login are now blocked.',
          ]),
        ], { accent_color: theme.warn }),
      ],
    }))

  } catch (err) {

    await reply_error(interaction, 'Failed to Suspend Account', err)

  }

}
