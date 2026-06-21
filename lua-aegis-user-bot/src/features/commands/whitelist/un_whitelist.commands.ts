import {
  ChatInputCommandInteraction,
  MessageFlags,
  RepliableInteraction,
  SlashCommandBuilder,
}                                                            from 'discord.js'
import { Command }                                            from '@type/command'
import { component, error, roles }                            from '@utils'
import { resolve_project_or_pick }                            from '@utils/permissions'
import { render_project_picker }                              from '@utils/project_picker_render'
import { stash_pending }                                      from '@utils/project_pending_action'
import * as aegis                                             from '@integrations/api/lua_aegis.api'

// - /un_whitelist user — DELETE the user row from a project. this is "remove from registry", NOT a  - \\
// -  ban. for permanent ban, use /blacklist instead.                                                  - \\
// - flow: user_get → resolve current script_key → DELETE /users with that key. ephemeral throughout   - \\
// -  (admin-only operation, no public announcement per spec).                                          - \\

/**
 * @description core single-user delete action. shared by execute() and project_pick dispatcher.
 *   resolves the user's current script_key via aegis.user_get, then deletes the row outright via
 *   aegis.users_delete_v3. NOT a ban — buyer can be re-whitelisted with a fresh key later.
 * @param {RepliableInteraction} interaction
 * @param {{ project_uuid: string; project_name: string; api_key: string }} ctx
 * @param {{ user_id: string; user_tag: string }} args
 * @returns {Promise<void>}
 */
export async function action_unwhitelist(

  interaction: RepliableInteraction,
  ctx        : { project_uuid: string; project_name: string; api_key: string },
  args       : { user_id: string; user_tag: string },

): Promise<void> {

  // - lookup first to grab script_key. user_get 404s when there's no row → "not registered" failure.  -\\
  let __script_key: string | undefined
  try {
    const r       = await aegis.user_get(ctx.api_key, ctx.project_uuid, args.user_id)
    __script_key  = r.user_data?.user_key
  } catch (err) {
    error.debug_err('UN_WHITELIST_LOOKUP', err)
  }

  if (!__script_key) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text(`## Failed to Unwhitelist!\n<@${args.user_id}> doesn't seem to be registered in \`${ctx.project_name}\`.`),
            ],
          }),
        ],
      }),
    })
    return
  }

  try {

    await aegis.users_delete_v3(ctx.api_key, ctx.project_uuid, { script_key: __script_key })

    // - auto-remove buyer role when any panel for this project has the toggle on. best-effort. - \\
    await roles.sync_buyer_roles(interaction, ctx.project_uuid, args.user_id, 'remove')

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.success,
            components  : [
              component.text(`## User Unwhitelisted!\n<@${args.user_id}> is no longer registered in \`${ctx.project_name}\`.`),
            ],
          }),
        ],
      }),
    })

  } catch (err) {
    const __msg  = error.extract_err_msg(err)
    const __code = error.extract_err_code(err)
    error.debug_err('UN_WHITELIST', err)

    const __body = __code === 'NOT_FOUND'
      ? `## Failed to Unwhitelist!\n<@${args.user_id}> doesn't seem to be registered in \`${ctx.project_name}\`.`
      : `## Failed to Unwhitelist!\n- Error: \`${__msg}\``

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [component.text(__body)],
          }),
        ],
      }),
    })
  }

}

export const command: Command = {

  data: new SlashCommandBuilder()
    .setName('unwhitelist')
    .setDescription('Remove a Discord user from a project (delete row — NOT a ban; use /blacklist for that)')
    .setDMPermission(false)
    .addUserOption(opt =>
      opt
        .setName('user')
        .setDescription('Discord user to remove')
        .setRequired(true),
    ),

  execute: async (interaction: ChatInputCommandInteraction): Promise<void> => {

    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    const target = interaction.options.getUser('user', true)
    const ctx    = await resolve_project_or_pick(interaction)

    if (ctx.ok === 'pick') {
      const __nonce = stash_pending({
        kind         : 'unwhitelist',
        user_id      : target.id,
        invoker_id   : interaction.user.id,
        project_names: Object.fromEntries(ctx.projects.map(p => [p.uuid, p.name])),
      })
      await interaction.editReply(render_project_picker(
        { id: target.id, tag: target.tag },
        ctx.projects,
        __nonce,
        'Unwhitelist',
      ))
      return
    }

    if (!ctx.ok) { await interaction.editReply(ctx.response); return }

    await action_unwhitelist(interaction, ctx, { user_id: target.id, user_tag: target.tag })

  },

}
