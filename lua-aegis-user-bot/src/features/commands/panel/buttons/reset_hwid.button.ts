import { ButtonInteraction }                                  from 'discord.js'
import { register_button }                                    from '@discord/registry'
import { resolve_panel_ctx }                                  from '@commands/panel/buttons/_panel_ctx'
import { with_key_selection }                                 from '@commands/panel/buttons/_panel_actions'

// - pb:hwid:<panel_id> — buyer-self "Reset HWID" button. with_key_selection lets the user pick which  - \\
// -  key to reset when they hold more than one; perform_reset_hwid (_panel_actions) does the reset +    - \\
// -  cooldown / disabled / banned / not-whitelisted handling.                                            - \\

register_button('pb:hwid:', async (interaction: ButtonInteraction) => {

  const ctx = await resolve_panel_ctx(interaction)
  if (!ctx) return

  await with_key_selection(interaction, ctx, 'hwid')

})
