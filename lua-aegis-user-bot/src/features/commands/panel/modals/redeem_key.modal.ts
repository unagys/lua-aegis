import { ModalSubmitInteraction, MessageFlags }                from 'discord.js'
import { register_modal }                                      from '@discord/registry'
import { component, error }                                    from '@utils'
import { get_api_key }                                         from '@managers/guild_config.manager'
import { panel_get }                                           from '@managers/guild_panels.manager'
import { panel_link }                                          from '@utils/panel_message_render'
import * as aegis                                              from '@integrations/api/lua_aegis.api'

// - pb_redeem:<panel_id> — modal submit handler for the panel "Redeem Key" button. resolves the     - \\
// -  panel row, calls aegis.redeem against the panel's project, and replies with success / a clear   - \\
// -  failure message. ephemeral throughout — buyers can re-run if they typo'd the key.                - \\

register_modal('pb_redeem:', async (interaction: ModalSubmitInteraction) => {

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const __panel_id = interaction.customId.slice('pb_redeem:'.length)
  if (!__panel_id || !interaction.guildId) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [component.text('This panel is from an older version. Ask an admin to re-run `/set_panel`.')],
          }),
        ],
      }),
    })
    return
  }

  const __panel = await panel_get(__panel_id).catch(() => null)
  if (!__panel || __panel.guild_id !== interaction.guildId || !__panel.project_uuid) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [component.text('This panel is no longer registered. Ask an admin to re-run `/set_panel`.')],
          }),
        ],
      }),
    })
    return
  }

  const __api_key = await get_api_key(__panel.guild_id).catch(() => null)
  if (!__api_key) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [component.text('This server is no longer connected to a Lua Aegis account. Ask an admin to re-run `/login`.')],
          }),
        ],
      }),
    })
    return
  }

  const __key = interaction.fields.getTextInputValue('redeem_key_input').trim()

  try {

    // - dashboard now resolves discord username + avatar server-side via the cached discord proxy,  -\\
    // -  so the bot just sends discord_id + key. saves one Discord API hop on the bot, keeps the     -\\
    // -  dashboard's row in sync with whatever Discord currently has on file for the user.            -\\
    await aegis.redeem(__api_key, __panel.project_uuid, {
      discord_id: interaction.user.id,
      key       : __key,
    })

    // - success: single-text container per spec. links to the panel MESSAGE (not just the channel)   -\\
    // -  so clicking jumps straight to the panel buttons. panel_link falls back to a channel mention -\\
    // -  if message_id is null (panel created but POST failed mid-setup).                             -\\
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            components: [
              component.text(`## Key Redeemed!\nYour key has been redeemed! You can now Get Script / Reset HWID in --> ${panel_link(__panel)}`),
            ],
          }),
        ],
      }),
    })

  } catch (err) {
    const __msg  = error.extract_err_msg(err)
    const __code = error.extract_err_code(err)
    error.debug_err('PB_REDEEM', err)

    // - branch on the dashboard's ______code so the buyer sees what's actually wrong:                 -\\
    // -    ALREADY_BOUND    → key is bound to a different Discord account (the spec's primary case).   -\\
    // -    ALREADY_HAS_KEY  → buyer already redeemed a key on this project.                            -\\
    // -    NOT_FOUND        → invalid key.                                                             -\\
    // -    EXPIRED          → key past key_expire.                                                     -\\
    // -    *                → fall back to the raw error message.                                       -\\
    const __body = (() => {
      switch (__code) {
        case 'ALREADY_BOUND':
          return '## Failed to Redeem Key\nIt seems this key is already used by another Discord account.'
        case 'ALREADY_HAS_KEY':
          return '## Failed to Redeem Key\nYou already have a key on this project. Use **Get Script** instead.'
        case 'NOT_FOUND':
          return '## Failed to Redeem Key\nThis key doesn\'t exist or is invalid. Double-check what you typed.'
        case 'EXPIRED':
          return '## Failed to Redeem Key\nThis key has expired. Ask the seller for a new one.'
        default:
          return `## Failed to Redeem Key\n- Error: \`${__msg}\``
      }
    })()

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            components: [component.text(__body)],
          }),
        ],
      }),
    })
  }

})
