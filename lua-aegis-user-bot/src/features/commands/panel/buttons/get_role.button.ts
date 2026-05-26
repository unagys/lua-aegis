import { ButtonInteraction, GuildMember }                     from 'discord.js'
import { register_button }                                    from '@discord/registry'
import { component, error, log_error }                        from '@utils'
import {
  resolve_panel_ctx,
  not_whitelisted_reply,
  blacklisted_reply,
  server_error_reply,
}                                                            from '@commands/panel/buttons/_panel_ctx'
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

  // - eligibility: must have a redeemed key for this project. NOT_FOUND → not whitelisted; other errors -\\
  // -  go to server_error_reply so a transient 5xx doesn't tell a whitelisted user to redeem again.      -\\
  let r: Awaited<ReturnType<typeof aegis.user_get>>
  try {
    r = await aegis.user_get(ctx.api_key, ctx.panel.project_uuid!, interaction.user.id)
  } catch (err) {
    const __code = error.extract_err_code(err)
    error.debug_err('PB_ROLE', err)
    if (__code === 'NOT_FOUND') {
      await interaction.editReply(not_whitelisted_reply(ctx.panel.id, 'Add Role'))
      return
    }
    await log_error(interaction.client, err as Error, 'PB_ROLE_USER_GET', {
      user : interaction.user.tag,
      guild: interaction.guild?.name ?? 'DM',
      code : __code,
    }).catch(() => {})
    await interaction.editReply(server_error_reply('Add Role'))
    return
  }

  if (!r.user_data?.user_key) {
    await interaction.editReply(not_whitelisted_reply(ctx.panel.id, 'Add Role'))
    return
  }

  // - blacklisted users don't get the buyer role back. /blacklist already strips it; this guards   -\\
  // -  the reverse path where someone tries to claim it post-ban.                                   -\\
  if (r.user_data.status === 'banned') {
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
