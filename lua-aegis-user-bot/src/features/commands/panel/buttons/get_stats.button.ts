import { ButtonInteraction }                                  from 'discord.js'
import { register_button }                                    from '@discord/registry'
import { resolve_panel_ctx }                                  from '@commands/panel/buttons/_panel_ctx'
import { with_key_selection }                                 from '@commands/panel/buttons/_panel_actions'

// - pb:stats:<panel_id> — buyer-self "Get Stats" button. with_key_selection lets the user pick which  - \\
// -  key's stats to view when they hold more than one; perform_get_stats (_panel_actions) renders the   - \\
// -  curated stats layout.                                                                               - \\

register_button('pb:stats:', async (interaction: ButtonInteraction) => {

  const ctx = await resolve_panel_ctx(interaction)
  if (!ctx) return

  await with_key_selection(interaction, ctx, 'stats')

})
