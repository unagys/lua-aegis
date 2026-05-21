import { ButtonInteraction }                                  from 'discord.js'
import { register_button }                                    from '@discord/registry'
import { component, error }                                   from '@utils'
import {
  resolve_panel_ctx,
  not_whitelisted_reply,
  blacklisted_reply,
}                                                            from '@commands/panel/buttons/_panel_ctx'
import * as aegis                                             from '@integrations/api/lua_aegis.api'

// - pb:script:<panel_id> — buyer "Get Script" button. layout (success):                              - \\
// -    container 1: ## Loader Script + tagline                                                        - \\
// -    container 2: ```lua\nscript_key="<key>";\n<loader>\n``` + warning footer                       - \\
// -    container 3: action_row[ "Mobile Copy" (secondary) ]                                            - \\
// -  failure → not_whitelisted_reply with Redeem Key accessory (shared section).                       - \\
// - the Mobile Copy button opens a modal with the loader + key in a paragraph TextInput so mobile      - \\
// -  users can long-press select-all and copy. handler is in script_mobile.button.ts.                   - \\

register_button('pb:script:', async (interaction: ButtonInteraction) => {

  const ctx = await resolve_panel_ctx(interaction)
  if (!ctx) return

  try {

    const r     = await aegis.user_get(ctx.api_key, ctx.panel.project_uuid!, interaction.user.id).catch(() => null)
    const __key = r?.user_data?.user_key

    if (!r || typeof __key !== 'string' || __key.length === 0) {
      await interaction.editReply(not_whitelisted_reply(ctx.panel.id, 'Get Script'))
      return
    }

    // - blacklisted users can read Get Stats but not pull a fresh script. surface the shared blacklist -\\
    // -  reply with a Get Stats accessory so they can self-serve the ban_reason.                        -\\
    if (r.user_data.status === 'banned') {
      await interaction.editReply(blacklisted_reply(ctx.panel.id, 'Get Script'))
      return
    }

    const __loader = ctx.panel.loader_script_text ?? ''
    const __body   = `script_key="${__key}";\n${__loader}`

    // - keep the code block under Discord's 4000-char limit per text component. larger loaders fall    -\\
    // -  back to a truncation marker; users hit Mobile Copy for the full payload via the modal route.   -\\
    const __max_len = 3500
    const __snippet = __body.length > __max_len
      ? `${__body.slice(0, __max_len)}\n-- ...truncated; click Mobile Copy for the full text`
      : __body

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            components: [component.text('## Loader Script\nCopy and paste this script into your executor:')],
          }),
          component.container({
            components: [
              component.text('```lua\n' + __snippet + '\n```\n-# ! Don\'t share your key or script with anyone else'),
            ],
          }),
          component.container({
            components: [
              component.action_row(
                component.secondary_button('Mobile Copy', `pb:script_mobile:${ctx.panel.id}`),
              ),
            ],
          }),
        ],
      }),
    })

  } catch (err) {
    const msg = error.extract_err_msg(err)
    error.debug_err('PB_SCRIPT', err)
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text('## Could Not Fetch Script'),
              component.divider(),
              component.text(`- Error: \`${msg}\``),
            ],
          }),
        ],
      }),
    })
  }

})
