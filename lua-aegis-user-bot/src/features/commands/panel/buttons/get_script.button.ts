import { ButtonInteraction }                                  from 'discord.js'
import { register_button }                                    from '@discord/registry'
import { resolve_panel_ctx }                                  from '@commands/panel/buttons/_panel_ctx'
import { with_key_selection }                                 from '@commands/panel/buttons/_panel_actions'

// - pb:script:<panel_id> — buyer "Get Script" button. with_key_selection lists the user's keys: 0 →   - \\
// -  not-whitelisted reply, 1 → deliver the loader straight away, >1 → render a key-selector (the      - \\
// -  pk: select handler then delivers for the chosen key). delivery + error handling live in            - \\
// -  perform_get_script (_panel_actions).                                                                - \\

register_button('pb:script:', async (interaction: ButtonInteraction) => {

  const ctx = await resolve_panel_ctx(interaction)
  if (!ctx) return

  await with_key_selection(interaction, ctx, 'script')

})
