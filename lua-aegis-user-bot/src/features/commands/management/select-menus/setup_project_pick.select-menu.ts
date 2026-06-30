import {
  ActionRowBuilder,
  ModalBuilder,
  StringSelectMenuInteraction,
  TextInputBuilder,
  TextInputStyle,
}                                                            from 'discord.js'
import { register_select }                                   from '@discord/registry'
import { component, error, log_error }                       from '@utils'
import { patch_panel_setup }                                 from '@utils/panel_setup_pending'
import { default_panel_title, default_panel_description }    from '@utils/panel_message_render'

// - setup_project:<nonce> select handler — fired when the operator picks a project from the         - \\
// -  /set_panel "Setup Project" dropdown. patches the pending record with project_uuid + name, then  - \\
// -  opens the panel-customize modal pre-filled with `${project_name} Control Panel` + boilerplate.   - \\
// - the modal cannot be opened from a deferred interaction in discord.js, so this handler MUST NOT   - \\
// -  call deferUpdate — modal is shown directly via interaction.showModal().                          - \\
// - keep the work before showModal to ONE light DB write: Discord voids the interaction token ~3s    - \\
// -  after the click, so an extra read here (which used to pull the full pending row incl. the        - \\
// -  up-to-64KB loader text) overran the budget and the modal silently never opened.                  - \\

register_select('setup_project:', async (interaction: StringSelectMenuInteraction) => {

  const __nonce        = interaction.customId.slice('setup_project:'.length)
  const __project_uuid = interaction.values[0]

  if (!__nonce || !__project_uuid) {
    await interaction.reply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [component.text('This picker is from an older message. Re-run `/set_panel`.')],
          }),
        ],
      }),
      ephemeral: true,
    })
    return
  }

  // - resolve the picked project's display name from the select menu itself — no DB read needed,    -\\
  // -  which keeps the pre-showModal work to a single light write.                                   -\\
  const __selected_option = interaction.component.options.find(o => o.value === __project_uuid)
  const __project_name    = __selected_option?.label || __project_uuid.slice(0, 8)

  // - one fast write: patch enforces nonce + freshness + invoker and refreshes the TTL. its return  -\\
  // -  tells us whether the pending session still exists, so a separate read is unnecessary.          -\\
  let __patched = false
  try {
    __patched = await patch_panel_setup(__nonce, { project_uuid: __project_uuid, project_name: __project_name }, interaction.user.id)
  } catch (err) {
    error.debug_err('SETUP_PROJECT_PICK_PATCH', err)
    log_error(interaction.client, err as Error, 'SETUP_PROJECT_PICK_PATCH', {
      user_id : interaction.user.id,
      guild_id: interaction.guildId,
    }).catch(() => {})
    await interaction.reply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text('## Setup Session Unavailable'),
              component.divider(),
              component.text('Could not save this project pick. Try again in a minute or contact support.'),
            ],
          }),
        ],
      }),
      ephemeral: true,
    })
    return
  }

  if (!__patched) {
    await interaction.reply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [component.text('This picker has expired or was already used. Re-run `/set_panel`.')],
          }),
        ],
      }),
      ephemeral: true,
    })
    return
  }

  // - open the customize modal. defaults match the design mockup; max lengths fit Discord's limits.  -\\
  const __modal = new ModalBuilder()
    .setCustomId(`panel_customize:${__nonce}`)
    .setTitle('Customize Panel')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('panel_title')
          .setLabel('Panel title')
          .setStyle(TextInputStyle.Short)
          .setMaxLength(256)
          .setRequired(true)
          .setValue(default_panel_title(__project_name)),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('panel_description')
          .setLabel('Panel description')
          .setStyle(TextInputStyle.Paragraph)
          .setMaxLength(1024)
          .setRequired(true)
          .setValue(default_panel_description(__project_name)),
      ),
    )

  await interaction.showModal(__modal)

})
