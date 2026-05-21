import { ChatInputCommandInteraction, MessageFlags } from 'discord.js'
import { component, theme, edit_panel, reply_error }  from '@utils'
import * as aegis                                     from '@integrations/api/aegis.api'

/**
 * @description /key generate — generate a new AEGIS license key
 * @param {ChatInputCommandInteraction} interaction
 * @returns {Promise<void>}
 */
export async function handle_generate(interaction: ChatInputCommandInteraction): Promise<void> {

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const label        = interaction.options.getString('label',     true)
  const script_id    = interaction.options.getString('script_id', true)
  const expires_days = interaction.options.getInteger('expires_days') ?? undefined
  const hwid_limit   = interaction.options.getInteger('hwid_limit')   ?? undefined

  try {

    const result = await aegis.api_key_generate({ label, script_id, expires_days, hwid_limit })

    const expire_str = result.expires_at
      ? `<t:${Math.floor(new Date(result.expires_at).getTime() / 1000)}:R>`
      : 'never'

    await edit_panel(interaction, component.build_message({
      components: [
        component.container([
          component.text('## License Key Generated'),
          component.divider(),
          component.text([
            `- Key: \`${result.key}\``,
            `- Label: \`${result.label}\``,
            `- HWID limit: \`${result.hwid_limit}\``,
            `- Expires: ${expire_str}`,
          ]),
        ], { accent_color: theme.ok }),
      ],
    }))

  } catch (err) {

    await reply_error(interaction, 'Failed to Generate Key', err)

  }

}
