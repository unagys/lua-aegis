import { ChatInputCommandInteraction, MessageFlags } from 'discord.js'
import { component, theme, edit_panel, reply_error }  from '@utils'
import * as aegis                                     from '@integrations/api/aegis.api'

/**
 * @description /key revoke — revoke an AEGIS license key
 * @param {ChatInputCommandInteraction} interaction
 * @returns {Promise<void>}
 */
export async function handle_revoke(interaction: ChatInputCommandInteraction): Promise<void> {

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const key    = interaction.options.getString('key',    true)
  const reason = interaction.options.getString('reason') ?? undefined

  try {

    await aegis.api_key_revoke({ key, reason })

    await edit_panel(interaction, component.build_message({
      components: [
        component.container([
          component.text([
            '## Key Revoked',
            `- Key: \`${key}\``,
            ...(reason ? [`- Reason: ${reason}`] : []),
          ]),
        ], { accent_color: theme.err }),
      ],
    }))

  } catch (err) {

    await reply_error(interaction, 'Failed to Revoke Key', err)

  }

}
