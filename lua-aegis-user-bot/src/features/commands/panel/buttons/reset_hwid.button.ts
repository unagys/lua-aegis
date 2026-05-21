import { ButtonInteraction }                                  from 'discord.js'
import { register_button }                                    from '@discord/registry'
import { component, error }                                   from '@utils'
import {
  resolve_panel_ctx,
  not_whitelisted_reply,
  blacklisted_reply,
  hwid_cooldown_reply,
  hwid_disabled_reply,
}                                                            from '@commands/panel/buttons/_panel_ctx'
import * as aegis                                             from '@integrations/api/lua_aegis.api'

// - pb:hwid:<panel_id> — buyer-self "Reset HWID" button. clears the user's stored hardware id on    - \\
// -  the panel's project; the next loader execution rebinds.                                          - \\
// - layout:                                                                                            - \\
// -    success      → 1 container, section "## HWID Reset Successfully!" + "Get Stats" accessory       - \\
// -    no_hwid_yet  → not_whitelisted_reply (user has no row → "Reset HWID" failure with Redeem)       - \\
// -    BANNED       → blacklisted_reply (server returns 403 BANNED for banned rows)                    - \\
// -    other errors → not_whitelisted_reply (defensive — covers 404 + transient server errors)         - \\

register_button('pb:hwid:', async (interaction: ButtonInteraction) => {

  const ctx = await resolve_panel_ctx(interaction)
  if (!ctx) return

  try {

    const r = await aegis.reset_hwid(ctx.api_key, ctx.panel.project_uuid!, interaction.user.id)

    if (r.no_hwid_yet) {
      // - user redeemed but never executed the loader, OR they're not whitelisted at all. surface the  -\\
      // -  shared failure with Redeem Key — covers both states without an extra API round-trip.        -\\
      await interaction.editReply(not_whitelisted_reply(ctx.panel.id, 'Reset HWID'))
      return
    }

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            components: [
              component.section({
                content: [
                  '## HWID Reset Successfully!',
                  'Your HWID has been reset. You can now use the script on a new device.',
                ],
                accessory: component.secondary_button('Get Stats', `pb:stats:${ctx.panel.id}`),
              }),
            ],
          }),
        ],
      }),
    })

  } catch (err) {
    const __code = error.extract_err_code(err)
    error.debug_err('PB_HWID', err)
    // - banned users get the dedicated blacklist surface so they see the "click Get Stats to see why" -\\
    // -  hint instead of the generic "redeem first" copy.                                              -\\
    if (__code === 'BANNED') {
      await interaction.editReply(blacklisted_reply(ctx.panel.id, 'Reset HWID'))
      return
    }
    // - per-project hwid_reset_cd_h cooldown: server returns 429 + COOLDOWN with the remaining hours - \\
    // -  baked into the message. surface it verbatim so the user knows how long to wait.              - \\
    if (__code === 'COOLDOWN') {
      const __msg = error.extract_err_msg(err).replace(/^\[\d+\]\s*/, '')
      await interaction.editReply(hwid_cooldown_reply(ctx.panel.id, __msg))
      return
    }
    // - allow_hwid_reset = false on the project: feature switched off by the owner. - \\
    if (__code === 'FORBIDDEN') {
      await interaction.editReply(hwid_disabled_reply(ctx.panel.id))
      return
    }
    await interaction.editReply(not_whitelisted_reply(ctx.panel.id, 'Reset HWID'))
  }

})
