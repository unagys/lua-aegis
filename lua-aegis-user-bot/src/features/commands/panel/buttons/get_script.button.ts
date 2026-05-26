import { ButtonInteraction }                                  from 'discord.js'
import { register_button }                                    from '@discord/registry'
import { component, error, log_error }                        from '@utils'
import {
  resolve_panel_ctx,
  not_whitelisted_reply,
  blacklisted_reply,
  server_error_reply,
}                                                            from '@commands/panel/buttons/_panel_ctx'
import * as aegis                                             from '@integrations/api/lua_aegis.api'

// - pb:script:<panel_id> — buyer "Get Script" button. layout (success):                              - \\
// -    container 1: ## Loader Script + tagline                                                        - \\
// -    container 2: ```lua\nscript_key="<key>";\n<loader>\n``` + warning footer                       - \\
// -    container 3: action_row[ "Mobile Copy" (secondary) ]                                            - \\
// -  NOT_FOUND   → not_whitelisted_reply (no row → user genuinely needs to redeem)                    - \\
// -  banned      → blacklisted_reply                                                                   - \\
// -  other error → server_error_reply + log_error (5xx / network — DON'T tell the user they're not    - \\
// -                whitelisted when the actual problem is a transient server failure)                  - \\
// - the Mobile Copy button opens a modal with the loader + key in a paragraph TextInput so mobile      - \\
// -  users can long-press select-all and copy. handler is in script_mobile.button.ts.                   - \\

register_button('pb:script:', async (interaction: ButtonInteraction) => {

  const ctx = await resolve_panel_ctx(interaction)
  if (!ctx) return

  let r: Awaited<ReturnType<typeof aegis.user_get>>
  try {
    r = await aegis.user_get(ctx.api_key, ctx.panel.project_uuid!, interaction.user.id)
  } catch (err) {
    const __code = error.extract_err_code(err)
    error.debug_err('PB_SCRIPT', err)
    if (__code === 'NOT_FOUND') {
      await interaction.editReply(not_whitelisted_reply(ctx.panel.id, 'Get Script'))
      return
    }
    await log_error(interaction.client, err as Error, 'PB_SCRIPT', {
      user : interaction.user.tag,
      guild: interaction.guild?.name ?? 'DM',
      code : __code,
    }).catch(() => {})
    await interaction.editReply(server_error_reply('Get Script'))
    return
  }

  const __key = r?.user_data?.user_key
  if (typeof __key !== 'string' || __key.length === 0) {
    // - 2xx response but no key on the row — shouldn't normally happen, defensive against a malformed - \\
    // -  user_data envelope. treat as "not whitelisted" so the user has a clear next step.             - \\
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

})
