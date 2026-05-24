import {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  MessageFlags,
  RepliableInteraction,
  SlashCommandBuilder,
}                                                                              from 'discord.js'
import { Command }                                                              from '@type/command'
import { component, error }                                                     from '@utils'
import { resolve_project_or_pick, resolve_project_silent }                      from '@utils/permissions'
import { render_sessions_message }                                              from '@utils/sessions_render'
import { render_project_picker }                                                from '@utils/project_picker_render'
import { stash_pending }                                                        from '@utils/project_pending_action'
import * as aegis                                                               from '@integrations/api/lua_aegis.api'

// - /kill_session user session_id — direct CLI to kill ONE session by id. multi-project guilds get  - \\
// - the interactive picker (session_id is held in the pending action cache while the user picks).    - \\
// - on shutdown:false the API has already expired or removed the row → surface a "session is gone"   - \\
// - warning along with a refreshed list.                                                              - \\

/**
 * @description core single-session kill action. shared by execute() and project_pick dispatcher.
 *   refreshes the sessions list after the call so the operator sees the now-shorter set.
 * @param {RepliableInteraction} interaction
 * @param {{ project_uuid: string; project_name: string; api_key: string }} ctx
 * @param {{ user_id: string; user_tag: string; session_id: string }}        args
 * @returns {Promise<void>}
 */
export async function action_kill_one(

  interaction: RepliableInteraction,
  ctx        : { project_uuid: string; project_name: string; api_key: string },
  args       : { user_id: string; user_tag: string; session_id: string },

): Promise<void> {

  try {

    const r = await aegis.session_shutdown(ctx.api_key, ctx.project_uuid, args.session_id)

    if (!r.shutdown) {
      const list = await aegis.user_sessions(ctx.api_key, ctx.project_uuid, args.user_id).catch(() => null)
      const __payload = list
        ? render_sessions_message(
            { id: args.user_id, tag: args.user_tag },
            { uuid: ctx.project_uuid, name: ctx.project_name },
            list.sessions,
          )
        : null

      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.warning,
              components  : [
                component.text('## Session Already Gone'),
                component.divider(),
                component.text(`Session \`${args.session_id.slice(0, 8)}…\` is no longer active. ${list ? 'Showing current list.' : 'Run `/view_session` to refresh.'}`),
              ],
            }),
            ...(__payload ? __payload.components : []),
          ],
        }),
      })
      return
    }

    const list = await aegis.user_sessions(ctx.api_key, ctx.project_uuid, args.user_id)
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.success,
            components  : [
              component.text('## Kill Queued'),
              component.divider(),
              component.text([
                `- Target : <@${args.user_id}>`,
                `- Project: \`${ctx.project_name}\``,
                `- Session: \`${args.session_id}\``,
              ]),
              component.text('Session terminates on its next heartbeat (~20s).'),
            ],
          }),
          ...render_sessions_message(
            { id: args.user_id, tag: args.user_tag },
            { uuid: ctx.project_uuid, name: ctx.project_name },
            list.sessions,
          ).components,
        ],
      }),
    })

  } catch (err) {
    const msg = error.extract_err_msg(err)
    error.debug_err('KILL_SESSION', err)
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text('## Kill Failed'),
              component.divider(),
              component.text(`- Error: \`${msg}\``),
            ],
          }),
        ],
      }),
    })
  }

}

export const command: Command = {

  data: new SlashCommandBuilder()
    .setName('kill_session')
    .setDescription('Force-expire ONE specific session for a Discord user (use /shutdown_session to kill all)')
    .setDMPermission(false)
    .addUserOption(opt =>
      opt
        .setName('user')
        .setDescription('Discord user whose session to kill')
        .setRequired(true),
    )
    .addStringOption(opt =>
      opt
        .setName('session_id')
        .setDescription('Specific session id (use the autocomplete suggestions)')
        .setRequired(true)
        .setAutocomplete(true),
    ),

  autocomplete: async (interaction: AutocompleteInteraction) => {

    const __focused = interaction.options.getFocused(true)

    if (__focused.name !== 'session_id') return

    // - AutocompleteInteraction.options.getUser is not available; resolve snowflake via .get('user'). - \\
    const __target_id = interaction.options.get('user')?.value as string | undefined
    if (!__target_id) { await interaction.respond([]).catch(() => {}); return }

    // - autocomplete uses the silent project resolver: returns the only project on single-project    -\\
    // -  accounts, null otherwise. on multi-project accounts the autocomplete is empty by design —    -\\
    // -  the user submits the slash and the project picker handles the rest.                          -\\
    const ctx = await resolve_project_silent(interaction)
    if (!ctx) { await interaction.respond([]).catch(() => {}); return }

    try {

      const list = await aegis.user_sessions(ctx.api_key, ctx.project_uuid, __target_id)
      const __q  = (__focused.value ?? '').toString().toLowerCase()

      const __matches = list.sessions.filter(s => {
        if (!__q) return true
        if (s.session_id.toLowerCase().startsWith(__q))         return true
        if ((s.roblox_username ?? '').toLowerCase().includes(__q)) return true
        if ((s.place_name      ?? '').toLowerCase().includes(__q)) return true
        if ((s.place_id        ?? '').toLowerCase().includes(__q)) return true
        return false
      })

      // - format: `#1 — <session_id…> — Username: <rbx> — <PlaceName>`. fallback chain for missing  - \\
      // - fields: roblox_username → '—', place_name → place_id → '—'. discord caps autocomplete    - \\
      // - name at 100 chars, so the slice guards the tail in case place_name is unusually long.    - \\
      const __out = __matches.slice(0, 25).map((s, i) => {
        const __sid   = `${s.session_id.slice(0, 8)}…`
        const __user  = s.roblox_username ?? '—'
        const __place = s.place_name ?? s.place_id ?? '—'
        return {
          name : `#${i + 1} — ${__sid} — Username: ${__user} — ${__place}`.slice(0, 100),
          value: s.session_id,
        }
      })

      await interaction.respond(__out).catch(() => {})

    } catch (err) {
      error.debug_err('KILL_SESSION_AUTOCOMPLETE', err)
      await interaction.respond([]).catch(() => {})
    }

  },

  execute: async (interaction: ChatInputCommandInteraction): Promise<void> => {

    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    const target       = interaction.options.getUser('user', true)
    const __session_id = interaction.options.getString('session_id', true)
    const ctx          = await resolve_project_or_pick(interaction)

    if (ctx.ok === 'pick') {
      const __nonce = stash_pending({
        kind         : 'kill',
        user_id      : target.id,
        invoker_id   : interaction.user.id,
        session_id   : __session_id,
        project_names: Object.fromEntries(ctx.projects.map(p => [p.uuid, p.name])),
      })
      await interaction.editReply(render_project_picker(
        { id: target.id, tag: target.tag },
        ctx.projects,
        __nonce,
        'Kill session',
      ))
      return
    }

    if (!ctx.ok) { await interaction.editReply(ctx.response); return }

    await action_kill_one(interaction, ctx, {
      user_id   : target.id,
      user_tag  : target.tag,
      session_id: __session_id,
    })

  },

}
