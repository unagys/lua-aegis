import { ButtonInteraction }                                  from 'discord.js'
import { register_button }                                    from '@discord/registry'
import { component, error, log_error }                        from '@utils'
import {
  resolve_panel_ctx,
  not_whitelisted_reply,
  server_error_reply,
}                                                            from '@commands/panel/buttons/_panel_ctx'
import * as aegis                                             from '@integrations/api/lua_aegis.api'

// - pb:stats:<panel_id> — buyer-self "Get Stats" button. fetches the user's curated stats for the   - \\
// -  panel's project and renders the 2-container layout (heading + section with the user's avatar    - \\
// -  thumbnail accessory).                                                                             - \\
// - layout:                                                                                            - \\
// -    container 1: ## Your Execution Statistics                                                       - \\
// -    container 2: section with the stat lines + thumbnail(discord avatar) accessory                   - \\
// -    NOT_FOUND       → not_whitelisted_reply (no row)                                                  - \\
// -    other errors    → server_error_reply + log_error (5xx / network — not a whitelist problem)        - \\

register_button('pb:stats:', async (interaction: ButtonInteraction) => {

  const ctx = await resolve_panel_ctx(interaction)
  if (!ctx) return

  let __stats
  try {
    const r  = await aegis.user_stats(ctx.api_key, ctx.panel.project_uuid!, interaction.user.id)
    __stats  = r.stats
  } catch (err) {
    const __code = error.extract_err_code(err)
    error.debug_err('PB_STATS', err)
    if (__code === 'NOT_FOUND') {
      await interaction.editReply(not_whitelisted_reply(ctx.panel.id, 'Get Stats'))
      return
    }
    await log_error(interaction.client, err as Error, 'PB_STATS', {
      user : interaction.user.tag,
      guild: interaction.guild?.name ?? 'DM',
      code : __code,
    }).catch(() => {})
    await interaction.editReply(server_error_reply('Get Stats'))
    return
  }

  const __key_md      = __stats.key ? `|| **${__stats.key}** ||` : '*no key on record*'
  // - terminology matches the dashboard keys page: `No HWID` (nothing bound yet) vs `Assigned`.    -\\
  const __hwid_status = __stats.fingerprint_set ? '**Assigned**' : '**No HWID**'
  const __reset_str   = __stats.last_reset_at ? `**<t:${__stats.last_reset_at}:R>**` : '**Never**'
  const __seen_str    = __stats.last_seen_at  ? `**<t:${__stats.last_seen_at}:R>**`  : '**Never executed**'
  const __expire_str  = __stats.key_expire    ? `**<t:${__stats.key_expire}:R>**`    : '**Never**'
  const __ban_str     = __stats.banned
    ? `**Yes${__stats.ban_reason ? ` — ${__stats.ban_reason}` : ''}**`
    : '**No**'

  const __lines: string[] = [
    `- Total Executions: **${__stats.total_executions ?? 0}x**`,
    `- Active Sessions: **${__stats.active_sessions ?? 0}**`,
    `- HWID Status: ${__hwid_status}`,
    `- Key: ${__key_md}`,
    `- Total HWID Resets: **${__stats.total_resets ?? 0}**`,
    `- Last Reset: ${__reset_str}`,
    `- Last Seen: ${__seen_str}`,
    `- Last Executor: **${__stats.last_executor ?? '—'}**`,
    `- Expires At: ${__expire_str}`,
    `- Banned: ${__ban_str}`,
  ]
  if (__stats.user_note) __lines.push(`- Note: ${__stats.user_note}`)

  await interaction.editReply({
    ...component.build_message({
      components: [
        component.container({
          components: [component.text('## Your Execution Statistics')],
        }),
        component.container({
          components: [
            component.section({
              content  : __lines,
              accessory: component.thumbnail(interaction.user.displayAvatarURL({ size: 256 })),
            }),
          ],
        }),
      ],
    }),
  })

})
