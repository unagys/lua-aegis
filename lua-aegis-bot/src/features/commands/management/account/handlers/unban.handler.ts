import { ChatInputCommandInteraction, MessageFlags } from 'discord.js'
import { component, theme, edit_panel, reply_error }  from '@utils'
import * as aegis                                     from '@integrations/api/aegis.api'

/**
 * @description /account unban — lift a suspension
 * @param {ChatInputCommandInteraction} interaction
 * @returns {Promise<void>}
 */
export async function handle_unban(interaction: ChatInputCommandInteraction): Promise<void> {

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const target = interaction.options.getUser('user', true)

  try {

    await aegis.api_account_unban(target.id)

    await edit_panel(interaction, component.build_message({
      components: [
        component.container([
          component.text([
            '## Suspension Lifted',
            `- User: <@${target.id}>`,
            '- Their access has been restored.',
          ]),
        ], { accent_color: theme.ok }),
      ],
    }))

  } catch (err) {

    await reply_error(interaction, 'Failed to Lift Suspension', err)

  }

}
