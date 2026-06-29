import {
  ModalSubmitInteraction,
  TextChannel,
  MessageFlags,
}                                                            from 'discord.js'
import { register_modal }                                    from '@discord/registry'
import { component, error, log_error }                       from '@utils'
import { pop_panel_setup, type panel_setup_pending }         from '@utils/panel_setup_pending'
import { render_panel_message }                              from '@utils/panel_message_render'
import {
  panel_create,
  panel_delete,
  panel_set_message_id,
}                                                            from '@managers/guild_panels.manager'

// - panel_customize:<nonce> modal handler — final step of the /set_panel flow.                       - \\
// -  pops the pending record, INSERTs bot_guild_panels with the operator-customized title + desc,     - \\
// -  posts the buyer-facing panel message to the chosen channel, then patches message_id back onto    - \\
// -  the row. if the channel POST fails the row is rolled back so the operator can just retry         - \\
// -  /set_panel after fixing perms — no orphan rows, no manual /delete_panel needed.                   - \\

register_modal('panel_customize:', async (interaction: ModalSubmitInteraction) => {

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const __nonce = interaction.customId.slice('panel_customize:'.length)
  if (!__nonce) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [component.text('This modal is from an older message. Re-run `/set_panel`.')],
          }),
        ],
      }),
    })
    return
  }

  let __pending: panel_setup_pending | null
  try {
    __pending = await pop_panel_setup(__nonce, interaction.user.id)
  } catch (err) {
    error.debug_err('PANEL_CUSTOMIZE_PENDING_POP', err)
    log_error(interaction.client, err as Error, 'PANEL_CUSTOMIZE_PENDING_POP', {
      user_id : interaction.user.id,
      guild_id: interaction.guildId,
    }).catch(() => {})
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text('## Setup Session Unavailable'),
              component.divider(),
              component.text('Could not load this setup session. Try again in a minute or contact support.'),
            ],
          }),
        ],
      }),
    })
    return
  }

  if (!__pending) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [component.text('This panel-setup session has expired. Re-run `/set_panel`.')],
          }),
        ],
      }),
    })
    return
  }

  if (__pending.invoker_id !== interaction.user.id) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [component.text('Only the user who ran `/set_panel` can finish this setup.')],
          }),
        ],
      }),
    })
    return
  }

  if (!__pending.project_uuid || !__pending.project_name) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [component.text('Project pick was lost. Re-run `/set_panel`.')],
          }),
        ],
      }),
    })
    return
  }

  const __title = interaction.fields.getTextInputValue('panel_title').trim()
  const __desc  = interaction.fields.getTextInputValue('panel_description').trim()

  // !!! 1. INSERT bot_guild_panels (without message_id) !!! \\

  let __row
  try {
    __row = await panel_create({
      guild_id           : __pending.guild_id,
      channel_id         : __pending.channel_id,
      project_uuid       : __pending.project_uuid,
      manager_role_id    : __pending.manager_role_id,
      buyer_role_id      : __pending.buyer_role_id,
      panel_title        : __title,
      panel_description  : __desc,
      loader_script_text : __pending.loader_script_text,
    })
  } catch (err) {
    error.debug_err('PANEL_CUSTOMIZE_INSERT', err)
    log_error(interaction.client, err as Error, 'PANEL_CUSTOMIZE_INSERT', {
      user_id : interaction.user.id,
      guild_id: interaction.guildId,
    }).catch(() => {})
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text('## Panel Setup Failed'),
              component.divider(),
              component.text('Could not save this panel. Try again in a minute or contact support.'),
            ],
          }),
        ],
      }),
    })
    return
  }

  // !!! 2. POST the panel message to the target channel !!! \\

  let __message_id: string | null = null
  try {
    const __channel = await interaction.client.channels.fetch(__pending.channel_id)
    if (!__channel || !__channel.isTextBased() || !('send' in __channel)) {
      throw new Error('target channel is not a text channel the bot can post in')
    }
    const __msg = await (__channel as TextChannel).send({
      ...render_panel_message({ panel_id: __row.id, title: __title, description: __desc }),
    })
    __message_id = __msg.id
  } catch (err) {
    error.debug_err('PANEL_CUSTOMIZE_POST', err)
    log_error(interaction.client, err as Error, 'PANEL_CUSTOMIZE_POST', {
      user_id : interaction.user.id,
      guild_id: interaction.guildId,
      channel_id: __pending.channel_id,
    }).catch(() => {})
    // - rollback: drop the row we just inserted so the failed setup leaves no orphan. swallow the     -\\
    // -  delete error — if it somehow fails the next /set_panel will surface a unique-constraint hit   -\\
    // -  and the operator can clean up manually with /delete_panel.                                    -\\
    await panel_delete(__row.id, __pending.guild_id).catch(e => {
      error.debug_err('PANEL_CUSTOMIZE_ROLLBACK', e)
      log_error(interaction.client, e as Error, 'PANEL_CUSTOMIZE_ROLLBACK', {
        user_id : interaction.user.id,
        guild_id: interaction.guildId,
      }).catch(() => {})
    })
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text(`## Failed to Create Panel\nThe bot can't post in <#${__pending.channel_id}>. Give it **View Channel** + **Send Messages**, then run \`/set_panel\` again.`),
            ],
          }),
        ],
      }),
    })
    return
  }

  // !!! 3. PATCH message_id onto the row !!! \\

  try {
    await panel_set_message_id(__row.id, __message_id)
  } catch (err) {
    error.debug_err('PANEL_CUSTOMIZE_SET_MESSAGE_ID', err)
    log_error(interaction.client, err as Error, 'PANEL_CUSTOMIZE_SET_MESSAGE_ID', {
      user_id : interaction.user.id,
      guild_id: interaction.guildId,
      panel_id: __row.id,
    }).catch(() => {})
    // - non-fatal: the message is up, the row exists. message_id stays null until next setup. -\\
  }

  // - spec layout: two top-level containers (no accent stripe). heading + a body container that pairs -\\
  // -  the field list with a divider(2) and the follow-up sentence.                                    -\\
  await interaction.editReply({
    ...component.build_message({
      components: [
        component.container({
          components: [
            component.text(`## Panel Created!\nPanel has been added in <#${__pending.channel_id}>.`),
          ],
        }),
        component.container({
          components: [
            component.text([
              `- Channel           : <#${__pending.channel_id}>`,
              `- Registered Project: \`${__pending.project_name}\``,
              `- Manager Role      : <@&${__pending.manager_role_id}>`,
              `- Buyer Role        : <@&${__pending.buyer_role_id}>`,
              `- Panel ID          : \`${__row.id}\``,
            ]),
            component.divider(2),
            component.text('Now buyers can Get Script, Reset HWID, or do anything else via the panel in that channel.'),
          ],
        }),
      ],
    }),
  })

})
