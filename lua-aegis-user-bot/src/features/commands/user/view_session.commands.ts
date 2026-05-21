import {
  ChatInputCommandInteraction,
  MessageFlags,
  RepliableInteraction,
  SlashCommandBuilder,
}                                                            from 'discord.js'
import { Command }                                            from '@type/command'
import { component, error }                                   from '@utils'
import { resolve_project_or_pick }                            from '@utils/permissions'
import { render_sessions_message }                            from '@utils/sessions_render'
import { render_project_picker }                              from '@utils/project_picker_render'
import { stash_pending }                                      from '@utils/project_pending_action'
import * as aegis                                             from '@integrations/api/lua_aegis.api'

// - /view_session user — list active sessions for a Discord user on one project. multi-project      - \\
// - guilds get the project-picker dropdown (handled by project_pick.select-menu.ts).                  - \\

/**
 * @description core view-sessions action. shared by execute() and project_pick dispatcher so a user
 *   can either invoke the slash command directly or land here via the project picker.
 *   the interaction must already be deferred (deferReply or deferUpdate) — only calls editReply.
 * @param {RepliableInteraction} interaction
 * @param {{ project_uuid: string; project_name: string; api_key: string }} ctx
 * @param {{ user_id: string; user_tag: string }}                            args
 * @returns {Promise<void>}
 */
export async function action_view(

  interaction: RepliableInteraction,
  ctx        : { project_uuid: string; project_name: string; api_key: string },
  args       : { user_id: string; user_tag: string },

): Promise<void> {

  try {

    // - migrated to v3 user_get: returns full user_data + flat sessions in one round-trip. -\\
    const result = await aegis.user_get(ctx.api_key, ctx.project_uuid, args.user_id)

    await interaction.editReply(render_sessions_message(
      { id: args.user_id, tag: args.user_tag },
      { uuid: ctx.project_uuid, name: ctx.project_name },
      result.sessions,
    ))

  } catch (err) {
    const msg = error.extract_err_msg(err)
    error.debug_err('VIEW_SESSION', err)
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

}

export const command: Command = {

  data: new SlashCommandBuilder()
    .setName('view_session')
    .setDescription('List active script sessions for a Discord user')
    .setDMPermission(false)
    .addUserOption(opt =>
      opt
        .setName('user')
        .setDescription('Discord user whose sessions to list')
        .setRequired(true),
    ),

  execute: async (interaction: ChatInputCommandInteraction): Promise<void> => {

    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    const target = interaction.options.getUser('user', true)
    const ctx    = await resolve_project_or_pick(interaction)

    if (ctx.ok === 'pick') {
      // - probe each reachable project in parallel for sessions belonging to the target user. only      - \\
      // - projects where the target has ≥1 active session make it into the dropdown — projects with     - \\
      // - zero sessions for this user are noise here (they always render an empty "no sessions" reply   - \\
      // - after pick). 404 / network failures count as "no sessions" so a flaky project doesn't break    - \\
      // - the rest of the picker.                                                                        - \\
      const __session_counts = await Promise.all(
        ctx.projects.map(p =>
          aegis.user_get_sessions(ctx.api_key, p.uuid, target.id)
            .then (r => r.sessions.length)
            .catch(() => 0),
        ),
      )
      const __with_sessions = ctx.projects.filter((_, i) => __session_counts[i] > 0)

      // - zero matches across every reachable project — tell the admin instead of an empty dropdown. - \\
      if (__with_sessions.length === 0) {
        await interaction.editReply({
          ...component.build_message({
            components: [
              component.container({
                components: [
                  component.text(`## No Active Sessions\n<@${target.id}> has no active sessions on any project you manage.`),
                ],
              }),
            ],
          }),
        })
        return
      }

      // - exactly one project has sessions — skip the picker, dispatch straight to action_view. - \\
      if (__with_sessions.length === 1) {
        const __p = __with_sessions[0]
        await action_view(
          interaction,
          { project_uuid: __p.uuid, project_name: __p.name, api_key: ctx.api_key },
          { user_id: target.id, user_tag: target.tag },
        )
        return
      }

      const __nonce = stash_pending({
        kind         : 'view',
        user_id      : target.id,
        invoker_id   : interaction.user.id,
        project_names: Object.fromEntries(__with_sessions.map(p => [p.uuid, p.name])),
      })
      await interaction.editReply(render_project_picker(
        { id: target.id, tag: target.tag },
        __with_sessions,
        __nonce,
        'View sessions',
      ))
      return
    }

    if (!ctx.ok) { await interaction.editReply(ctx.response); return }

    await action_view(interaction, ctx, { user_id: target.id, user_tag: target.tag })

  },

}
