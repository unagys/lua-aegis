import {
  ChatInputCommandInteraction,
  MessageFlags,
  RepliableInteraction,
  SlashCommandBuilder,
}                                                            from 'discord.js'
import { Command }                                            from '@type/command'
import { component, error }                                   from '@utils'
import { resolve_project_or_pick }                            from '@utils/permissions'
import { render_project_picker }                              from '@utils/project_picker_render'
import { stash_pending }                                      from '@utils/project_pending_action'
import * as aegis                                             from '@integrations/api/lua_aegis.api'

// - /shutdown_session user — kill ALL active sessions for a Discord user on one project. multi-      - \\
// - project guilds get the project-picker dropdown.                                                   - \\

/**
 * @description core batch-shutdown action. fetches user sessions, loops session_shutdown across all
 *   of them, and replies with a kill/fail summary. shared by execute() and project_pick dispatcher.
 * @param {RepliableInteraction} interaction
 * @param {{ project_uuid: string; project_name: string; api_key: string }} ctx
 * @param {{ user_id: string }} args
 * @returns {Promise<void>}
 */
export async function action_shutdown_all(

  interaction: RepliableInteraction,
  ctx        : { project_uuid: string; project_name: string; api_key: string },
  args       : { user_id: string },

): Promise<void> {

  try {

    // - migrated to v3 sync user_shutdown: server fetches the session list, force-expires every    -\\
    // -  one, and waits up to 25s for each loader to confirm via heartbeat. response carries        -\\
    // -  terminated/pending/elapsed_time so we surface the real outcome instead of guessing.          -\\
    const result = await aegis.user_shutdown(ctx.api_key, ctx.project_uuid, args.user_id, undefined)

    if (result.terminated === 0 && result.pending === 0) {
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.warning,
              components  : [component.text(`No active sessions to shut down for <@${args.user_id}>.`)],
            }),
          ],
        }),
      })
      return
    }

    const __pending_line = result.pending > 0
      ? `- Pending  : \`${result.pending}\` (still waiting on heartbeat ack — will terminate within ~20s)`
      : null

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: result.pending === 0 ? component.accent.success : component.accent.warning,
            components  : [
              component.text(result.pending === 0 ? '## Shutdown Complete' : '## Shutdown — Partial'),
              component.divider(),
              component.text([
                `- User       : <@${args.user_id}>`,
                `- Project    : \`${ctx.project_name}\``,
                `- Terminated : \`${result.terminated}\``,
                ...(__pending_line ? [__pending_line] : []),
                `- Elapsed    : \`${result.elapsed_time}ms\``,
              ]),
              component.text(result.pending === 0
                ? 'All sessions confirmed terminated.'
                : 'Some sessions did not confirm in time. They will still terminate when the loader next heartbeats.',
              ),
            ],
          }),
        ],
      }),
    })

  } catch (err) {
    const msg = error.extract_err_msg(err)
    error.debug_err('SHUTDOWN_SESSION', err)
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text('## Shutdown Failed'),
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
    .setName('shutdown_session')
    .setDescription('Force-expire every active session for a Discord user')
    .setDMPermission(false)
    .addUserOption(opt =>
      opt
        .setName('user')
        .setDescription('Discord user whose sessions to kill')
        .setRequired(true),
    ),

  execute: async (interaction: ChatInputCommandInteraction): Promise<void> => {

    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    const target = interaction.options.getUser('user', true)
    const ctx    = await resolve_project_or_pick(interaction)

    if (ctx.ok === 'pick') {
      const __nonce = stash_pending({
        kind         : 'shutdown',
        user_id      : target.id,
        invoker_id   : interaction.user.id,
        project_names: Object.fromEntries(ctx.projects.map(p => [p.uuid, p.name])),
      })
      await interaction.editReply(render_project_picker(
        { id: target.id, tag: target.tag },
        ctx.projects,
        __nonce,
        'Shutdown sessions',
      ))
      return
    }

    if (!ctx.ok) { await interaction.editReply(ctx.response); return }

    await action_shutdown_all(interaction, ctx, { user_id: target.id })

  },

}
