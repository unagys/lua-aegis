import { ButtonInteraction, GuildMember }                     from 'discord.js'
import { register_button }                                    from '@discord/registry'
import { component, error }                                   from '@utils'
import { resolve_panel_ctx }                                  from '@commands/panel/buttons/_panel_ctx'

// - pb:unrole:<panel_id> — fired from the "Unequip Role" affordance shown when Get Role detects the - \\
// -  user already has the buyer_role. removes the role; replies with a tiny confirmation.            - \\
// - intentionally permissive: if the user no longer has the role (e.g., they clicked twice quickly)  - \\
// -  we still report success.                                                                         - \\

register_button('pb:unrole:', async (interaction: ButtonInteraction) => {

  const ctx = await resolve_panel_ctx(interaction)
  if (!ctx) return

  if (!ctx.panel.buyer_role_id) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [component.text('This panel has no buyer role configured.')],
          }),
        ],
      }),
    })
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

  try {

    // - refresh member.roles.cache from REST before the check. interaction.member is a snapshot from   - \\
    // - the interaction payload; for buttons on long-lived panel messages it may not reflect a role    - \\
    // - the user just lost/gained, leading to a no-op remove. .fetch() repopulates roles.cache.        - \\
    const __fresh = await __member.fetch().catch(() => __member)
    if (__fresh.roles.cache.has(ctx.panel.buyer_role_id)) {
      await __fresh.roles.remove(ctx.panel.buyer_role_id, 'lua-aegis panel: Unequip Role click')
    }

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            components: [component.text(`## Role Removed\nYou no longer have the role <@&${ctx.panel.buyer_role_id}>.`)],
          }),
        ],
      }),
    })

  } catch (err) {
    const msg = error.extract_err_msg(err)
    error.debug_err('PB_UNROLE', err)
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text('## Could Not Remove Role'),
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
