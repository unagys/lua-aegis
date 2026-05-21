import {
  ActionRowBuilder,
  ButtonInteraction,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
}                                                            from 'discord.js'
import { register_button }                                   from '@discord/registry'
import { component, error }                                  from '@utils'
import { get_api_key }                                       from '@managers/guild_config.manager'
import { panel_get }                                         from '@managers/guild_panels.manager'
import { parse_panel_button_id }                             from '@utils/panel_message_render'
import * as aegis                                            from '@integrations/api/lua_aegis.api'

// - pb:script_mobile:<panel_id> — opens a modal with `script_key="<key>";\n<loader>` pre-filled in a - \\
// -  paragraph TextInput so mobile users can long-press to select-all + copy. modal submit is a no-   - \\
// -  op (handled by script_mobile.modal.ts) — clicking Submit just confirms the copy gesture.         - \\
// - cannot deferReply before showModal (Discord rejects modal-after-defer), so this handler does      - \\
// -  NOT defer. error path uses interaction.reply ephemeral.                                           - \\

const __modal_max = 4000  // - Discord TextInputStyle.Paragraph hard limit -\\

register_button('pb:script_mobile:', async (interaction: ButtonInteraction) => {

  const __parsed = parse_panel_button_id(interaction.customId)
  if (!__parsed || !interaction.guildId) {
    await interaction.reply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [component.text('This button is from an older message. Click **Get Script** again.')],
          }),
        ],
      }),
      ephemeral: true,
    })
    return
  }

  let __body = ''
  try {
    const __panel = await panel_get(__parsed.panel_id)
    if (!__panel || __panel.guild_id !== interaction.guildId || !__panel.project_uuid) {
      throw new Error('panel no longer registered')
    }
    const __api_key = await get_api_key(__panel.guild_id)
    if (!__api_key) throw new Error('server not logged in')

    const r     = await aegis.user_get(__api_key, __panel.project_uuid, interaction.user.id).catch(() => null)
    const __key = r?.user_data?.user_key
    if (!r || typeof __key !== 'string' || __key.length === 0) {
      throw new Error('not whitelisted — click Redeem Key first')
    }

    __body = `script_key="${__key}";\n${__panel.loader_script_text ?? ''}`
  } catch (err) {
    const msg = error.extract_err_msg(err)
    error.debug_err('PB_SCRIPT_MOBILE_PREP', err)
    await interaction.reply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text('## Could Not Open Mobile Copy'),
              component.divider(),
              component.text(`- Error: \`${msg}\``),
            ],
          }),
        ],
      }),
      ephemeral: true,
    })
    return
  }

  // - paragraph TextInput maxLength is 4000. truncate gracefully and warn in-modal so users know -\\
  // -  what they're getting. larger loaders are rare; cap is a Discord constraint, not ours.       -\\
  const __value = __body.length > __modal_max
    ? `${__body.slice(0, __modal_max - 80)}\n-- truncated to fit Discord's modal cap; ask an admin for the full file`
    : __body

  const __modal = new ModalBuilder()
    .setCustomId(`pb_script_mobile:${__parsed.panel_id}`)
    .setTitle('Mobile Copy — Loader Script')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('loader_text')
          .setLabel('Long-press to select-all + copy')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(false)
          .setMaxLength(__modal_max)
          .setValue(__value),
      ),
    )

  await interaction.showModal(__modal)

})
