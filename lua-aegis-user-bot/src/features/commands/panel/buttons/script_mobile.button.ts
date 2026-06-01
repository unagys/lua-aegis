import {
  ActionRowBuilder,
  ButtonInteraction,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
}                                                            from 'discord.js'
import { register_button }                                   from '@discord/registry'
import { component, error, log_error }                       from '@utils'
import { get_api_key }                                       from '@managers/guild_config.manager'
import { panel_get }                                         from '@managers/guild_panels.manager'
import { parse_panel_button_id }                             from '@utils/panel_message_render'
import { key_belongs_to_user }                               from '@commands/panel/buttons/_panel_actions'
import * as aegis                                            from '@integrations/api/lua_aegis.api'

// - pb:script_mobile:<panel_id> — opens a modal with `script_key="<key>";\n<loader>` pre-filled in a - \\
// -  paragraph TextInput so mobile users can long-press to select-all + copy. modal submit is a no-   - \\
// -  op (handled by script_mobile.modal.ts) — clicking Submit just confirms the copy gesture.         - \\
// - cannot deferReply before showModal (Discord rejects modal-after-defer), so this handler does      - \\
// -  NOT defer. error path uses interaction.reply ephemeral.                                           - \\

const __modal_max = 4000  // - Discord TextInputStyle.Paragraph hard limit -\\

// - shared ephemeral reply builder. modal flow can't defer, so error states use interaction.reply.   - \\
function __error_reply(heading: string, body: string) {
  return {
    ...component.build_message({
      components: [
        component.container({
          accent_color: component.accent.danger,
          components  : [
            component.text(`## ${heading}`),
            component.text(body),
          ],
        }),
      ],
    }),
    ephemeral: true,
  }
}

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

  const __panel = await panel_get(__parsed.panel_id).catch(() => null)
  if (!__panel || __panel.guild_id !== interaction.guildId || !__panel.project_uuid) {
    await interaction.reply(__error_reply('Panel No Longer Registered', 'Ask an admin to re-run `/set_panel`.'))
    return
  }
  const __api_key = await get_api_key(__panel.guild_id).catch(() => null)
  if (!__api_key) {
    await interaction.reply(__error_reply('Server Not Connected', 'Ask an admin to re-run `/login`.'))
    return
  }

  // - extra segment (when present) is the specific key's user_id chosen in Get Script — resolves the  -\\
  // -  exact key for multi-key users. SECURITY: custom_ids are client-controlled, so we only honor it  -\\
  // -  when it's genuinely one of the caller's keys; otherwise fall back to their canonical key by      -\\
  // -  discord_id (never another user's key).                                                          -\\
  let __identifier = interaction.user.id
  if (__parsed.extra && await key_belongs_to_user(__api_key, __panel.project_uuid, interaction.user.id, __parsed.extra)) {
    __identifier = __parsed.extra
  }

  let __key: string | undefined
  try {
    const r = await aegis.user_get(__api_key, __panel.project_uuid, __identifier)
    __key   = r.user_data?.user_key
  } catch (err) {
    const __code = error.extract_err_code(err)
    error.debug_err('PB_SCRIPT_MOBILE_PREP', err)
    if (__code === 'NOT_FOUND') {
      await interaction.reply(__error_reply('Not Whitelisted', "You don't have a key for this project yet. Click **Redeem Key** on the panel first."))
      return
    }
    await log_error(interaction.client, err as Error, 'PB_SCRIPT_MOBILE_USER_GET', {
      user : interaction.user.tag,
      guild: interaction.guild?.name ?? 'DM',
      code : __code,
    }).catch(() => {})
    await interaction.reply(__error_reply("Couldn't Open Mobile Copy", "Something went wrong on our side. Try again in a moment — if it keeps happening, contact support."))
    return
  }

  if (typeof __key !== 'string' || __key.length === 0) {
    await interaction.reply(__error_reply('Not Whitelisted', "You don't have a key for this project yet. Click **Redeem Key** on the panel first."))
    return
  }

  const __body = `script_key="${__key}";\n${__panel.loader_script_text ?? ''}`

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
