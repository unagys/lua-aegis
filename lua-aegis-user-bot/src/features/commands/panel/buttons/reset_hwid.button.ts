import { ButtonInteraction }                                  from 'discord.js'
import { register_button }                                    from '@discord/registry'
import { component, error, log_error }                        from '@utils'
import {
  resolve_panel_ctx,
  not_whitelisted_reply,
  blacklisted_reply,
  hwid_cooldown_reply,
  hwid_disabled_reply,
  no_hwid_yet_reply,
  server_error_reply,
}                                                            from '@commands/panel/buttons/_panel_ctx'
import * as aegis                                             from '@integrations/api/lua_aegis.api'

// - pb:hwid:<panel_id> — buyer-self "Reset HWID" button. clears the user's stored hardware id on    - \\
// -  the panel's project; the next loader execution rebinds.                                          - \\
// - layout:                                                                                            - \\
// -    success       → 1 container, section "## HWID Reset Successfully!" + "Get Stats" accessory      - \\
// -    no_hwid_yet   → no_hwid_yet_reply (user redeemed but hasn't executed yet — NOT not_whitelisted)  - \\
// -    NOT_FOUND     → not_whitelisted_reply (no row in project — genuine case)                          - \\
// -    BANNED        → blacklisted_reply (server returns 403 BANNED for banned rows)                     - \\
// -    COOLDOWN      → hwid_cooldown_reply (429 with remaining hours)                                     - \\
// -    FORBIDDEN     → hwid_disabled_reply (allow_hwid_reset off)                                          - \\
// -    other errors  → server_error_reply + log_error (5xx / network / timeout — don't blame the user)    - \\

register_button('pb:hwid:', async (interaction: ButtonInteraction) => {

  const ctx = await resolve_panel_ctx(interaction)
  if (!ctx) return

  try {

    const r = await aegis.reset_hwid(ctx.api_key, ctx.panel.project_uuid!, interaction.user.id)

    if (r.no_hwid_yet) {
      // - user redeemed key but hasn't executed the loader yet. distinct from "not whitelisted" — they  -\\
      // -  already have a key, they just need to run the script to bind their first HWID.                -\\
      await interaction.editReply(no_hwid_yet_reply(ctx.panel.id))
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
    // - NOT_FOUND = no users row for this discord_id in this project = genuinely not whitelisted. - \\
    if (__code === 'NOT_FOUND') {
      await interaction.editReply(not_whitelisted_reply(ctx.panel.id, 'Reset HWID'))
      return
    }
    // - anything else (5xx / network / timeout) is a server-side problem — don't tell the user to redeem - \\
    // -  again. log to production for support visibility.                                                  - \\
    await log_error(interaction.client, err as Error, 'PB_HWID', {
      user : interaction.user.tag,
      guild: interaction.guild?.name ?? 'DM',
      code : __code,
    }).catch(() => {})
    await interaction.editReply(server_error_reply('Reset HWID'))
  }

})
