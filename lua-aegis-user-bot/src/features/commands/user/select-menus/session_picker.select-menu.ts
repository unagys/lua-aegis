import { StringSelectMenuInteraction }                  from 'discord.js'
import { register_select }                              from '@discord/registry'
import { component, error }                             from '@utils'
import { resolve_project_for_button }                   from '@utils/permissions'
import { render_session_detail }                        from '@utils/session_detail_render'
import { render_sessions_message }                      from '@utils/sessions_render'
import * as aegis                                       from '@integrations/api/lua_aegis.api'

// - select-menu handler for the session picker rendered by render_sessions_message.                   - \\
// - custom_id format: s:select:<project_uuid>:<discord_id> — the chosen session_id arrives via         - \\
// -  interaction.values[0] (the option's `value`).                                                      - \\
// - on pick: re-fetch user_sessions, find the matching session row, render the detail panel via        - \\
// -  render_session_detail. if the chosen session has expired between list render and pick, fall back   - \\
// -  to a refreshed list with a "session no longer active" warning.                                     - \\

interface __parsed_id {
  project_uuid: string
  discord_id  : string
}

/**
 * @description parse `s:select:<project_uuid>:<discord_id>` from a select-menu custom_id.
 * @param {string} custom_id
 * @returns {__parsed_id | null}
 */
function __parse(custom_id: string): __parsed_id | null {

  const parts = custom_id.split(':')
  if (parts.length < 4) return null
  const __project_uuid = parts[2]
  const __discord_id   = parts[3]
  if (!__project_uuid || !__discord_id) return null
  return { project_uuid: __project_uuid, discord_id: __discord_id }

}

register_select('s:select:', async (interaction: StringSelectMenuInteraction) => {

  await interaction.deferUpdate()

  const __p = __parse(interaction.customId)
  if (!__p) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            components: [component.text('This picker is from an older message. Run `/view_session` again to refresh.')],
          }),
        ],
      }),
    })
    return
  }

  const __session_id = interaction.values[0]
  if (!__session_id) return

  const ctx = await resolve_project_for_button(interaction, __p.project_uuid)
  if (!ctx.ok) { await interaction.editReply(ctx.reply); return }

  try {

    const list      = await aegis.user_sessions(ctx.api_key, ctx.project_uuid, __p.discord_id)
    const __chosen  = list.sessions.find(s => s.session_id === __session_id)
    const __target  = await interaction.client.users.fetch(__p.discord_id).catch(() => null)
    const __view    = { id: __p.discord_id, tag: __target?.tag ?? __p.discord_id }
    const __project = { uuid: ctx.project_uuid, name: ctx.project_name }

    if (!__chosen) {
      // - session expired between list render and pick — fall back to refreshed list with note. -\\
      const __refreshed = render_sessions_message(__view, __project, list.sessions)
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              components: [component.text(`Session \`${__session_id.slice(0, 8)}…\` is no longer active.`)],
            }),
            ...__refreshed.components,
          ],
        }),
      })
      return
    }

    await interaction.editReply(render_session_detail(__view, __project, __chosen))

  } catch (err) {
    const msg = error.extract_err_msg(err)
    error.debug_err('SESSION_SELECT', err)
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text('## Lookup Failed'),
              component.divider(),
              component.text(`- Error: \`${msg}\``),
            ],
          }),
        ],
      }),
    })
  }

})
