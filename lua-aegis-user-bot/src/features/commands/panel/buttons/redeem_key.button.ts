import {
  ActionRowBuilder,
  ButtonInteraction,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
}                                                            from 'discord.js'
import { register_button }                                   from '@discord/registry'
import { component }                                         from '@utils'
import { parse_panel_button_id }                             from '@utils/panel_message_render'

// - pb:redeem:<panel_id> — buyer-facing button. opens a key-input modal; modal handler is at         - \\
// -  redeem_key.modal.ts (custom_id `pb_redeem:<panel_id>`).                                          - \\

register_button('pb:redeem:', async (interaction: ButtonInteraction) => {

  const __parsed = parse_panel_button_id(interaction.customId)
  if (!__parsed) {
    await interaction.reply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [component.text('This panel button is from an older version. Ask an admin to re-run `/set_panel`.')],
          }),
        ],
      }),
      ephemeral: true,
    })
    return
  }

  const __modal = new ModalBuilder()
    .setCustomId(`pb_redeem:${__parsed.panel_id}`)
    .setTitle('Redeem Key')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('redeem_key_input')
          .setLabel('Your script key')
          .setStyle(TextInputStyle.Short)
          .setMinLength(8)
          .setMaxLength(64)
          .setPlaceholder('Paste your key here')
          .setRequired(true),
      ),
    )

  await interaction.showModal(__modal)

})
