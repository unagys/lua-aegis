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

// - /message_session user message — broadcast a toast to all of a user's running sessions on one    - \\
// - project. multi-project guilds get the interactive picker; the message text is held in the        - \\
// - pending-action cache (in-memory, 10 min) while the user picks.                                    - \\

/**
 * @description core batch-message action. fetches user sessions and loops session_message across all
 *   of them with the same payload. shared by execute() and project_pick dispatcher.
 * @param {RepliableInteraction} interaction
 * @param {{ project_uuid: string; project_name: string; api_key: string }} ctx
 * @param {{ user_id: string; message_text: string }}                        args
 * @returns {Promise<void>}
 */
export async function action_message_all(

  interaction: RepliableInteraction,
  ctx        : { project_uuid: string; project_name: string; api_key: string },
  args       : { user_id: string; message_text: string },

): Promise<void> {

  try {

    // - migrated to v3 sync user_message: server fetches sessions, enqueues each toast, waits up    -\\
    // -  to 25s for delivery confirmation. response: delivered / pending / elapsed_time.              -\\
    const result = await aegis.user_message(ctx.api_key, ctx.project_uuid, args.user_id, {
      message: args.message_text,
    })

    if (result.delivered === 0 && result.pending === 0) {
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              components: [component.text(`No active sessions for <@${args.user_id}> on this project, nothing to message.`)],
            }),
          ],
        }),
      })
      return
    }

    const __pending_line = result.pending > 0
      ? `- Pending   : \`${result.pending}\` (waiting on heartbeat ack)`
      : null

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: result.pending === 0 ? component.accent.success : component.accent.warning,
            components  : [
              component.text(result.pending === 0 ? '## Message Delivered' : '## Message — Partial'),
              component.divider(),
              component.text([
                `- Recipient : <@${args.user_id}>`,
                `- Project   : \`${ctx.project_name}\``,
                `- Delivered : \`${result.delivered}\``,
                ...(__pending_line ? [__pending_line] : []),
                `- Elapsed   : \`${result.elapsed_time}ms\``,
              ]),
              component.text(result.pending === 0
                ? 'All sessions confirmed receipt.'
                : 'Some sessions did not confirm in time. The toast may still land on next heartbeat.',
              ),
            ],
          }),
        ],
      }),
    })

  } catch (err) {
    const msg = error.extract_err_msg(err)
    error.debug_err('MESSAGE_SESSION', err)
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text('## Message Failed'),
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
    .setName('message_session')
    .setDescription('Send a toast message to a user\'s running script sessions')
    .setDMPermission(false)
    .addUserOption(opt =>
      opt
        .setName('user')
        .setDescription('Discord user to message')
        .setRequired(true),
    )
    .addStringOption(opt =>
      opt
        .setName('message')
        .setDescription('Toast text (max 256 chars)')
        .setRequired(true)
        .setMaxLength(256),
    ),

  execute: async (interaction: ChatInputCommandInteraction): Promise<void> => {

    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    const target  = interaction.options.getUser('user', true)
    const message = interaction.options.getString('message', true)
    const ctx     = await resolve_project_or_pick(interaction)

    if (ctx.ok === 'pick') {
      const __nonce = stash_pending({
        kind         : 'message',
        user_id      : target.id,
        invoker_id   : interaction.user.id,
        message_text : message,
        project_names: Object.fromEntries(ctx.projects.map(p => [p.uuid, p.name])),
      })
      await interaction.editReply(render_project_picker(
        { id: target.id, tag: target.tag },
        ctx.projects,
        __nonce,
        'Message sessions',
      ))
      return
    }

    if (!ctx.ok) { await interaction.editReply(ctx.response); return }

    await action_message_all(interaction, ctx, { user_id: target.id, message_text: message })

  },

}
