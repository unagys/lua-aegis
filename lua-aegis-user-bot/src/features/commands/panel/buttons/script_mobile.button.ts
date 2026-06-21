import { ButtonInteraction, MessageFlags }                    from 'discord.js'
import { register_button }                                   from '@discord/registry'
import { component, error, log_error }                       from '@utils'
import { get_api_key }                                       from '@managers/guild_config.manager'
import { panel_get }                                         from '@managers/guild_panels.manager'
import { parse_panel_button_id }                             from '@utils/panel_message_render'
import { key_belongs_to_user }                               from '@commands/panel/buttons/_panel_actions'
import * as aegis                                            from '@integrations/api/lua_aegis.api'

// - pb:script_mobile:<panel_id>[:<user_id>] — ephemeral reply with script_key + loader wrapped in a    - \\
// -  single-backtick `inline code` span. (was a modal TextInput; now a plain message.)                  - \\
// - optional <user_id> = the key picked in Get Script; honored only after key_belongs_to_user (IDOR).   - \\

const __copy_max = 3700  // - headroom under the 4000-char Component V2 text budget (heading + backticks) -\\

// - shared ephemeral error payload — no `ephemeral` field, the defer already set the flag. -\\
function __error_payload(heading: string, body: string) {
  return component.build_message({
    components: [
      component.container({
        accent_color: component.accent.danger,
        components  : [
          component.text(`## ${heading}`),
          component.text(body),
        ],
      }),
    ],
  })
}

register_button('pb:script_mobile:', async (interaction: ButtonInteraction) => {

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const __parsed = parse_panel_button_id(interaction.customId)
  if (!__parsed || !interaction.guildId) {
    await interaction.editReply(component.build_message({
      components: [
        component.container({
          accent_color: component.accent.warning,
          components  : [component.text('This button is from an older message. Click **Get Script** again.')],
        }),
      ],
    }))
    return
  }

  const __panel = await panel_get(__parsed.panel_id).catch(() => null)
  if (!__panel || __panel.guild_id !== interaction.guildId || !__panel.project_uuid) {
    await interaction.editReply(__error_payload('Panel No Longer Registered', 'Ask an admin to re-run `/set_panel`.'))
    return
  }
  const __api_key = await get_api_key(__panel.guild_id).catch(() => null)
  if (!__api_key) {
    await interaction.editReply(__error_payload('Server Not Connected', 'Ask an admin to re-run `/login`.'))
    return
  }

  // - extra segment (when present) is the specific key's user_id chosen in Get Script — resolves the  -\\
  // -  exact key for multi-key users. SECURITY: custom_ids are client-controlled, so we only honor it  -\\
  // -  when it's genuinely one of the caller's keys; otherwise fall back to their canonical key.        -\\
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
      await interaction.editReply(__error_payload('Not Whitelisted', "You don't have a key for this project yet. Click **Redeem Key** on the panel first."))
      return
    }
    await log_error(interaction.client, err as Error, 'PB_SCRIPT_MOBILE_USER_GET', {
      user : interaction.user.tag,
      guild: interaction.guild?.name ?? 'DM',
      code : __code,
    }).catch(() => {})
    await interaction.editReply(__error_payload("Couldn't Open Mobile Copy", "Something went wrong on our side. Try again in a moment — if it keeps happening, contact support."))
    return
  }

  if (typeof __key !== 'string' || __key.length === 0) {
    await interaction.editReply(__error_payload('Not Whitelisted', "You don't have a key for this project yet. Click **Redeem Key** on the panel first."))
    return
  }

  const __body = `script_key="${__key}";\n${__panel.loader_script_text ?? ''}`

  // - cap to stay under the 4000-char Component V2 text budget (backticks + heading eat the rest). -\\
  const __snippet = __body.length > __copy_max
    ? `${__body.slice(0, __copy_max)}\n-- truncated to fit Discord's message limit; ask an admin for the full file`
    : __body

  await interaction.editReply({
    ...component.build_message({
      components: [
        component.container({
          components: [component.text('## Mobile Copy — Loader Script\nHold the script below to copy it, then paste into your executor:')],
        }),
        component.container({
          components: [
            component.text('`' + __snippet + '`\n-# ! Don\'t share your key or script with anyone else'),
          ],
        }),
      ],
    }),
  })

})
