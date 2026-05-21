import { ModalSubmitInteraction, MessageFlags }                from 'discord.js'
import { register_modal }                                      from '@discord/registry'
import { component, error }                                    from '@utils'
import { get_api_key }                                         from '@managers/guild_config.manager'
import * as aegis                                              from '@integrations/api/lua_aegis.api'

// - wl_edit:<user_id>:<project_uuid> — modal submit for the "Edit User" affordance on /whitelist's   - \\
// -  ALREADY_HAS_KEY failure. resolves the target's current script_key via aegis.user_get, then PATCH - \\
// -  /users with the operator-supplied note + expire_time. empty inputs are omitted from the patch    - \\
// -  body (preserve current values).                                                                   - \\
// - expire_days input contract:                                                                        - \\
// -    empty / whitespace            → omit (no change)                                                 - \\
// -    positive integer              → expire_time = `+Nd` (relative)                                   - \\
// -    'permanent' / '0' / 'never'   → not supported via this modal (out of scope) — admin re-whitelists - \\
// -    anything else                 → reject with a usage hint                                          - \\

register_modal('wl_edit:', async (interaction: ModalSubmitInteraction) => {

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const __parts = interaction.customId.split(':')
  if (__parts.length < 3 || !interaction.guildId) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [component.text('This modal is from an older message. Re-run `/whitelist` to refresh.')],
          }),
        ],
      }),
    })
    return
  }

  const __user_id      = __parts[1]
  const __project_uuid = __parts.slice(2).join(':')

  const __expire_input = interaction.fields.getTextInputValue('expire_days').trim()
  const __note_input   = interaction.fields.getTextInputValue('note').trim()

  // - parse expire_days. only positive integers accepted; reject other inputs with a usage hint so    -\\
  // -  the admin doesn't silently get an unchanged expiry when they meant to set "permanent".          -\\
  let __expire_time: string | undefined
  if (__expire_input.length > 0) {
    const __days = Number.parseInt(__expire_input, 10)
    if (!Number.isFinite(__days) || __days <= 0 || String(__days) !== __expire_input) {
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.danger,
              components  : [
                component.text('## Failed to Edit User'),
                component.text(`\`expire_days\` must be a positive integer (e.g. \`30\`). Got: \`${__expire_input}\``),
              ],
            }),
          ],
        }),
      })
      return
    }
    __expire_time = `+${__days}d`
  }

  const __api_key = await get_api_key(interaction.guildId).catch(() => null)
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

  // - users_patch keys off script_key; resolve the current key via user_get. -\\
  let __script_key: string | undefined
  try {
    const r       = await aegis.user_get(__api_key, __project_uuid, __user_id)
    __script_key  = r.user_data?.user_key
  } catch (err) {
    error.debug_err('WL_EDIT_LOOKUP', err)
  }

  if (!__script_key) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text('## Failed to Edit User'),
              component.text(`Could not find a key for <@${__user_id}> on this project — they may have been unwhitelisted in the meantime.`),
            ],
          }),
        ],
      }),
    })
    return
  }

  // - empty inputs are omitted from the body so unchanged fields stay on their current values. -\\
  const __body: { script_key: string; note?: string; expire_time?: string | number } = { script_key: __script_key }
  if (__note_input.length > 0) __body.note        = __note_input.slice(0, 256)
  if (__expire_time)            __body.expire_time = __expire_time

  // - if the admin submitted both fields blank, there's nothing to patch — show a no-op confirmation. -\\
  if (__body.note === undefined && __body.expire_time === undefined) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            components: [component.text(`No changes — both fields were empty for <@${__user_id}>.`)],
          }),
        ],
      }),
    })
    return
  }

  try {

    await aegis.users_patch(__api_key, __project_uuid, __body)

    const __changed: string[] = []
    if (__body.expire_time) __changed.push(`Expire: \`${__body.expire_time}\``)
    if (__body.note)        __changed.push(`Note: \`${__body.note}\``)

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.success,
            components  : [
              component.text(`## User Updated`),
              component.divider(),
              component.text([
                `- User: <@${__user_id}>`,
                ...__changed.map(c => `- ${c}`),
              ]),
            ],
          }),
        ],
      }),
    })

  } catch (err) {
    const __msg  = error.extract_err_msg(err)
    const __code = error.extract_err_code(err)
    error.debug_err('WL_EDIT', err)

    const __body_text = __code === 'NOT_FOUND'
      ? `## Failed to Edit User\n<@${__user_id}> has no key in this project anymore.`
      : `## Failed to Edit User\n- Error: \`${__msg}\``

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [component.text(__body_text)],
          }),
        ],
      }),
    })
  }

})
