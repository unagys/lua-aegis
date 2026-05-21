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
import * as aegis                                            from '@integrations/api/lua_aegis.api'

// - wl:edit:<user_id>:<project_uuid> — admin "Edit User" affordance shown on the /whitelist failure - \\
// -  reply when the target already has a key (ALREADY_HAS_KEY). pre-fetches the user's current note  - \\
// -  via aegis.user_get so the modal opens with that field already populated; the admin can extend    - \\
// -  the expiry or update the note without re-typing existing values.                                  - \\
// - cannot deferReply before showModal (Discord rejects modal-after-defer), so this handler relies on - \\
// -  the user_get round-trip completing within the 3-second interaction budget. cold cache is fine —   - \\
// -  the dashboard endpoint typically responds in <500ms.                                                - \\

register_button('wl:edit:', async (interaction: ButtonInteraction) => {

  const __parts = interaction.customId.split(':')
  if (__parts.length < 4 || !interaction.guildId) {
    await interaction.reply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [component.text('This button is from an older message. Re-run `/whitelist` to refresh.')],
          }),
        ],
      }),
      ephemeral: true,
    })
    return
  }

  const __user_id      = __parts[2]
  const __project_uuid = __parts.slice(3).join(':')   // - rejoin in case project_uuid contains colons (uuids don't, but defensive). -\\

  // - pre-fetch current values so the modal pre-fills sensibly. fail-soft: if user_get errors, open  -\\
  // -  the modal with empty fields rather than blocking the admin entirely.                           -\\
  let __current_note = ''
  try {
    const __api_key = await get_api_key(interaction.guildId)
    if (__api_key) {
      const r = await aegis.user_get(__api_key, __project_uuid, __user_id).catch(() => null)
      const __note_field = (r?.user_data as { note?: string | null; key_note?: string | null } | undefined)
      __current_note = __note_field?.note ?? __note_field?.key_note ?? ''
    }
  } catch (err) {
    error.debug_err('WL_EDIT_PREFETCH', err)
  }

  const __modal = new ModalBuilder()
    .setCustomId(`wl_edit:${__user_id}:${__project_uuid}`)
    .setTitle('Edit User')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('expire_days')
          .setLabel('Expire (days from now)')
          .setStyle(TextInputStyle.Short)
          .setMaxLength(8)
          .setRequired(false)
          .setPlaceholder('e.g., 30 — leave empty to keep current'),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('note')
          .setLabel('Admin note (optional)')
          .setStyle(TextInputStyle.Paragraph)
          .setMaxLength(256)
          .setRequired(false)
          .setValue(__current_note.slice(0, 256)),
      ),
    )

  await interaction.showModal(__modal)

})
