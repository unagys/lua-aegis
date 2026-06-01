import { StringSelectMenuInteraction }                        from 'discord.js'
import { register_select }                                    from '@discord/registry'
import { component }                                          from '@utils'
import { resolve_panel_ctx_for_select }                       from '@commands/panel/buttons/_panel_ctx'
import {
  dispatch_panel_action,
  is_panel_action_kind,
  key_belongs_to_user,
}                                                            from '@commands/panel/buttons/_panel_actions'

// - pk:<action>:<panel_id> — key-selector dispatcher. shown by with_key_selection when a buyer holds  - \\
// -  more than one key. the selected value is the chosen key's user_id; resolve_panel_ctx_for_select   - \\
// -  re-resolves the panel + api_key (deferring an update) and we run the action against that key.       - \\
// - SECURITY: select values are client-controlled, so we verify the picked user_id actually belongs to  - \\
// -  the requester before acting on it (otherwise a forged interaction could target another's key).      - \\

register_select('pk:', async (interaction: StringSelectMenuInteraction) => {

  const __parts      = interaction.customId.split(':')
  const __kind       = __parts[1]
  const __panel_id   = __parts[2]
  const __identifier = interaction.values[0]

  const ctx = await resolve_panel_ctx_for_select(interaction, __panel_id ?? '')
  if (!ctx) return

  const __stale_reply = component.build_message({
    components: [
      component.container({
        accent_color: component.accent.warning,
        components  : [component.text('This picker is from an older message. Click the panel button again.')],
      }),
    ],
  })

  if (!is_panel_action_kind(__kind) || !__identifier) {
    await interaction.editReply({ ...__stale_reply })
    return
  }

  // - ownership gate: the picked user_id must be one of the requester's own keys. - \\
  if (!await key_belongs_to_user(ctx.api_key, ctx.panel.project_uuid!, interaction.user.id, __identifier)) {
    await interaction.editReply({ ...__stale_reply })
    return
  }

  await dispatch_panel_action(interaction, ctx, __kind, __identifier)

})
