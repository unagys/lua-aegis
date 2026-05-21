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

// - /force_resethwid user — clear a user's HWID for one project. multi-project guilds get the       - \\
// - interactive picker dropdown.                                                                      - \\

/**
 * @description core HWID-reset action. clears the user's hardware id; the next execution rebinds.
 *   shared by execute() and project_pick dispatcher.
 * @param {RepliableInteraction} interaction
 * @param {{ project_uuid: string; project_name: string; api_key: string }} ctx
 * @param {{ user_id: string }} args
 * @returns {Promise<void>}
 */
export async function action_hwid_reset(

  interaction: RepliableInteraction,
  ctx        : { project_uuid: string; project_name: string; api_key: string },
  args       : { user_id: string },

): Promise<void> {

  try {

    const result = await aegis.reset_hwid(ctx.api_key, ctx.project_uuid, args.user_id)

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.success,
            components  : [
              component.text('## HWID Reset'),
              component.divider(),
              component.text([
                `- User            : <@${args.user_id}> (\`${args.user_id}\`)`,
                `- Project         : \`${ctx.project_name}\``,
                `- Internal user id: \`${result.user_id ?? '—'}\``,
              ]),
              component.text('Next execution by this user will bind a fresh HWID.'),
            ],
          }),
        ],
      }),
    })

  } catch (err) {
    const __code = error.extract_err_code(err)
    const __msg  = error.extract_err_msg(err).replace(/^\[\d+\]\s*/, '')
    error.debug_err('FORCE_RESETHWID', err)

    // - per-project hwid_reset_cd_h cooldown: warning accent + server-supplied message so the admin - \\
    // -  sees the remaining wait time and not a generic red "Reset Failed".                          - \\
    if (__code === 'COOLDOWN') {
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.warning,
              components  : [
                component.text('## Reset on Cooldown'),
                component.divider(),
                component.text([
                  `- User   : <@${args.user_id}> (\`${args.user_id}\`)`,
                  `- Project: \`${ctx.project_name}\``,
                ]),
                component.text(__msg),
              ],
            }),
          ],
        }),
      })
      return
    }

    // - allow_hwid_reset = false on the project: feature is off. tell the admin to flip the toggle - \\
    // -  in project settings.                                                                       - \\
    if (__code === 'FORBIDDEN') {
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.warning,
              components  : [
                component.text('## Reset Disabled'),
                component.divider(),
                component.text(`HWID reset is turned off for \`${ctx.project_name}\`. Enable it in the project settings if you want admins or users to be able to reset HWIDs.`),
              ],
            }),
          ],
        }),
      })
      return
    }

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text('## Reset Failed'),
              component.divider(),
              component.text(`- Error: \`${__msg}\``),
            ],
          }),
        ],
      }),
    })
  }

}

export const command: Command = {

  data: new SlashCommandBuilder()
    .setName('force_resethwid')
    .setDescription('Reset a Discord user\'s HWID for a project (next execution will rebind)')
    .setDMPermission(false)
    .addUserOption(opt =>
      opt
        .setName('user')
        .setDescription('Discord user whose HWID should be reset')
        .setRequired(true),
    ),

  execute: async (interaction: ChatInputCommandInteraction): Promise<void> => {

    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    const target = interaction.options.getUser('user', true)
    const ctx    = await resolve_project_or_pick(interaction)

    if (ctx.ok === 'pick') {
      const __nonce = stash_pending({
        kind         : 'hwid',
        user_id      : target.id,
        invoker_id   : interaction.user.id,
        project_names: Object.fromEntries(ctx.projects.map(p => [p.uuid, p.name])),
      })
      await interaction.editReply(render_project_picker(
        { id: target.id, tag: target.tag },
        ctx.projects,
        __nonce,
        'Reset HWID',
      ))
      return
    }

    if (!ctx.ok) { await interaction.editReply(ctx.response); return }

    await action_hwid_reset(interaction, ctx, { user_id: target.id })

  },

}
