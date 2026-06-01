import { ButtonInteraction, GuildMember }                     from 'discord.js'
import { register_button }                                    from '@discord/registry'
import { component, error }                                   from '@utils'
import {
  resolve_panel_ctx,
  not_whitelisted_reply,
  blacklisted_reply,
}                                                            from '@commands/panel/buttons/_panel_ctx'
import { reply_action_error }                                 from '@commands/panel/buttons/_panel_actions'
import * as aegis                                             from '@integrations/api/lua_aegis.api'

// - pb:role:<panel_id> — buyer "Get Role" button. verifies the user has redeemed a key for the      - \\
// -  panel's project, then assigns the panel's buyer_role.                                            - \\
// - layout:                                                                                            - \\
// -    success                  → plain "## Role Added!" container                                     - \\
// -    NOT_FOUND                → not_whitelisted_reply (no row → user genuinely needs to redeem)       - \\
// -    other user_get error     → server_error_reply (don't blame the user for transient server fail)    - \\
// -    banned                   → blacklisted_reply                                                       - \\
// -    already has role         → section "Failed to Add Role!" + "Unequip Role" danger accessory          - \\
// -    role-add API error       → "Could Not Assign Role" with the underlying error                        - \\

register_button('pb:role:', async (interaction: ButtonInteraction) => {

  const ctx = await resolve_panel_ctx(interaction)
  if (!ctx) return

  if (!ctx.panel.buyer_role_id) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [component.text('This panel has no buyer role configured. Ask an admin to re-run `/set_panel`.')],
          }),
        ],
      }),
    })
    return
  }

  // - eligibility: must hold at least one key in this project. user_keys returns an empty array (not  -\\
  // -  a 404) for non-whitelisted users, so a thrown error here is a transient 5xx / network fault —   -\\
  // -  surface server_error_reply rather than telling a whitelisted user to redeem again.             -\\
  let __keys: Awaited<ReturnType<typeof aegis.user_keys>>
  try {
    __keys = await aegis.user_keys(ctx.api_key, ctx.panel.project_uuid!, interaction.user.id)
  } catch (err) {
    await reply_action_error(interaction, ctx, err, 'Add Role', 'PB_ROLE_USER_KEYS')
    return
  }

  if (__keys.length === 0) {
    await interaction.editReply(not_whitelisted_reply(ctx.panel.id, 'Add Role'))
    return
  }

  // - blacklisted users don't get the buyer role back. /blacklist already strips it; this guards the -\\
  // -  reverse path. with multiple keys, a user qualifies as long as ANY key is not banned.           -\\
  if (__keys.every(k => k.status === 'banned')) {
    await interaction.editReply(blacklisted_reply(ctx.panel.id, 'Add Role'))
    return
  }

  const __member = interaction.member as GuildMember | null
  if (!__member) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [component.text('Could not resolve your guild membership. Try again.')],
          }),
        ],
      }),
    })
    return
  }

  // - refresh member.roles.cache from REST. interaction.member is a snapshot from the interaction   -\\
  // -  payload; for buttons on long-lived panel messages it may not reflect a role the user just     -\\
  // -  lost or gained, leading to an inaccurate "already have role" branch.                          -\\
  const __fresh = await __member.fetch().catch(() => __member)

  // - already-has-role branch: surface the "Unequip Role" affordance so users can self-toggle. -\\
  if (__fresh.roles.cache.has(ctx.panel.buyer_role_id)) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            components: [
              component.section({
                content: [
                  '## Failed to Add Role!',
                  `It seems you already have the role <@&${ctx.panel.buyer_role_id}>. Would you like to unequip it?`,
                ],
                accessory: component.danger_button('Unequip Role', `pb:unrole:${ctx.panel.id}`),
              }),
            ],
          }),
        ],
      }),
    })
    return
  }

  try {

    await __fresh.roles.add(ctx.panel.buyer_role_id, 'lua-aegis panel: Get Role click after key redemption')

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            components: [component.text(`## Role Added!\nYou now have the role <@&${ctx.panel.buyer_role_id}>.`)],
          }),
        ],
      }),
    })

  } catch (err) {
    const msg = error.extract_err_msg(err)
    error.debug_err('PB_ROLE', err)
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text('## Could Not Assign Role'),
              component.divider(),
              component.text(`- Error: \`${msg}\``),
              component.text('The bot may need a higher role position in the server\'s role list. Ask an admin.'),
            ],
          }),
        ],
      }),
    })
  }

})
