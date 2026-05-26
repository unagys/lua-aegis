import { ButtonInteraction, MessageFlags }                    from 'discord.js'
import * as component                                          from '@utils/components'
import { get_api_key }                                         from '@managers/guild_config.manager'
import { panel_get, bot_guild_panel }                          from '@managers/guild_panels.manager'
import { parse_panel_button_id }                               from '@utils/panel_message_render'

// - shared resolver for every pb:<action>:<panel_id> button. parses the custom_id, loads the panel  - \\
// -  row, verifies it still belongs to this guild + has a project_uuid, and pulls the api_key from   - \\
// -  the encrypted guild_config cache. on any failure path, deferReply (ephemeral) + edits with the   - \\
// -  appropriate user-facing message and returns null so the caller short-circuits.                   - \\

export interface panel_ctx {
  panel   : bot_guild_panel
  api_key : string
}

/**
 * @description resolve panel + api_key for a `pb:*` button click. defers the reply ephemeral up
 *   front so the handlers can simply `editReply` with their result. caller MUST return early when
 *   this returns null — the failure message has already been sent.
 * @param {ButtonInteraction} interaction
 * @returns {Promise<panel_ctx | null>}
 */
export async function resolve_panel_ctx(interaction: ButtonInteraction): Promise<panel_ctx | null> {

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const __parsed = parse_panel_button_id(interaction.customId)
  if (!__parsed || !interaction.guildId) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [component.text('This panel button is from an older version. Ask an admin to re-run `/set_panel`.')],
          }),
        ],
      }),
    })
    return null
  }

  const __panel = await panel_get(__parsed.panel_id).catch(() => null)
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
    return null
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
    return null
  }

  return { panel: __panel, api_key: __api_key }

}

/**
 * @description shared "not whitelisted" reply used by Get Script, Reset HWID, and Get Stats failure
 *   paths when the user has no redeemed key for the panel's project. surfaces a Redeem Key button
 *   that re-uses the panel's pb:redeem:<panel_id> handler so the failure → redeem → retry loop
 *   works without leaving the message thread.
 * @param {string} panel_id
 * @param {string} action_label - "Get Script" | "Reset HWID" | "Get Stats" | "Add Role"
 * @returns {ReturnType<typeof component.build_message>}
 */
export function not_whitelisted_reply(

  panel_id    : string,
  action_label: string,

): ReturnType<typeof component.build_message> {

  return component.build_message({
    components: [
      component.container({
        components: [
          component.section({
            content: [
              `## Failed to ${action_label}!`,
              'It seems you\'re not whitelisted in this project.',
              'If you have a script_key, you can redeem it.',
            ],
            accessory: component.success_button('Redeem Key', `pb:redeem:${panel_id}`),
          }),
        ],
      }),
    ],
  })

}

/**
 * @description shared "blacklisted" reply used by Get Script, Reset HWID, and Get Role when the
 *   user has been banned via /blacklist. surfaces a Get Stats button so the user can see the
 *   ban_reason / ban_until without leaving the message thread.
 * @param {string} panel_id
 * @param {string} action_label - "Get Script" | "Reset HWID" | "Add Role"
 * @returns {ReturnType<typeof component.build_message>}
 */
export function blacklisted_reply(

  panel_id    : string,
  action_label: string,

): ReturnType<typeof component.build_message> {

  return component.build_message({
    components: [
      component.container({
        components: [
          component.section({
            content: [
              `## Failed to ${action_label}!`,
              'You\'re blacklisted from this project. Click **Get Stats** to see why.',
            ],
            accessory: component.secondary_button('Get Stats', `pb:stats:${panel_id}`),
          }),
        ],
      }),
    ],
  })

}

/**
 * @description "Nothing to reset" reply — user redeemed a key but hasn't executed the loader yet,
 *   so there's no HWID bound to clear. distinct from not_whitelisted_reply (which means no row at
 *   all). points the user back to Get Script so they can run the loader and bind their first HWID.
 * @param {string} panel_id
 * @returns {ReturnType<typeof component.build_message>}
 */
export function no_hwid_yet_reply(

  panel_id: string,

): ReturnType<typeof component.build_message> {

  return component.build_message({
    components: [
      component.container({
        components: [
          component.section({
            content: [
              '## Nothing to Reset',
              "You haven't executed the script yet, so there's no device to reset. Run the script first — your device will be remembered after that.",
            ],
            accessory: component.success_button('Get Script', `pb:script:${panel_id}`),
          }),
        ],
      }),
    ],
  })

}

/**
 * @description generic server-side failure reply used when the dashboard API call throws something
 *   other than a known business-logic code (axios timeout / 5xx / network error). distinct from
 *   not_whitelisted_reply so a transient outage doesn't tell whitelisted users to redeem again.
 *   caller picks the action label so the heading reads naturally ("Couldn't Get Script", etc.).
 * @param {string} action_label - "Get Script" | "Reset HWID" | "Get Stats" | "Add Role"
 * @returns {ReturnType<typeof component.build_message>}
 */
export function server_error_reply(

  action_label: string,

): ReturnType<typeof component.build_message> {

  return component.build_message({
    components: [
      component.container({
        accent_color: component.accent.danger,
        components  : [
          component.text(`## Couldn't ${action_label}`),
          component.text("Something went wrong on our side. Try again in a moment — if it keeps happening, contact support."),
        ],
      }),
    ],
  })

}

/**
 * @description "HWID reset is on cooldown" reply. server sends back the remaining hours in the
 *   `error` field of the response envelope (e.g. "HWID reset is on cooldown. Try again in about
 *   12h."). caller passes that string in verbatim so the user sees the actual wait time.
 * @param {string} panel_id
 * @param {string} server_message - full message from /reset-hwid 429 response
 * @returns {ReturnType<typeof component.build_message>}
 */
export function hwid_cooldown_reply(

  panel_id      : string,
  server_message: string,

): ReturnType<typeof component.build_message> {

  return component.build_message({
    components: [
      component.container({
        components: [
          component.section({
            content: [
              '## Reset on Cooldown',
              server_message,
            ],
            accessory: component.secondary_button('Get Stats', `pb:stats:${panel_id}`),
          }),
        ],
      }),
    ],
  })

}

/**
 * @description "HWID reset disabled for this project" reply. fires when the project owner turned
 *   off `allow_hwid_reset` — the user-facing reset paths are blocked but the owner can still reset
 *   manually if needed.
 * @param {string} panel_id
 * @returns {ReturnType<typeof component.build_message>}
 */
export function hwid_disabled_reply(

  panel_id: string,

): ReturnType<typeof component.build_message> {

  return component.build_message({
    components: [
      component.container({
        components: [
          component.section({
            content: [
              '## Reset Disabled',
              'HWID reset is turned off for this project. Ask the script owner to enable it if you need to switch devices.',
            ],
            accessory: component.secondary_button('Get Stats', `pb:stats:${panel_id}`),
          }),
        ],
      }),
    ],
  })

}
