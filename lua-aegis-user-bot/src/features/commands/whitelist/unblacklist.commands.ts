import {
  ChatInputCommandInteraction,
  MessageFlags,
  RepliableInteraction,
  SlashCommandBuilder,
}                                                            from 'discord.js'
import { Command }                                            from '@type/command'
import { component, error }                                   from '@utils'
import { resolve_project_or_pick }                            from '@utils/permissions'
import { panels_for_project }                                 from '@managers/guild_panels.manager'
import { panel_link }                                         from '@utils/panel_message_render'
import { render_project_picker }                              from '@utils/project_picker_render'
import { stash_pending }                                      from '@utils/project_pending_action'
import * as aegis                                             from '@integrations/api/lua_aegis.api'

// - /unblacklist user — LIFT a ban placed via /blacklist. status flips back to 'active' (or         - \\
// -  'no_hwid' if fingerprint is null) AND the orphaned banned_hwids row is dropped server-side so   - \\
// -  the buyer can /v9/init from the same machine again. mirror of /blacklist:                        - \\
// -    success → admin's deferred ephemeral is silently dismissed (deleteReply); only the PUBLIC      - \\
// -                announcement remains. green accent so it reads as a "you're back" signal.           - \\
// -    failure → ephemeral error to admin. shared "not banned / not whitelisted" copy when the API    - \\
// -                returns already:true or 404 NOT_FOUND.                                              - \\

/**
 * @description core single-user unblacklist action. shared by execute() and project_pick dispatcher.
 *   calls /users/{id}/unban (idempotent: already:true when the user wasn't banned). on success the
 *   admin's deferred ephemeral is `deleteReply`'d so only the public followUp lands.
 * @param {RepliableInteraction} interaction
 * @param {{ project_uuid: string; project_name: string; api_key: string }} ctx
 * @param {{ user_id: string; user_tag: string }} args
 * @returns {Promise<void>}
 */
export async function action_unblacklist(

  interaction: RepliableInteraction,
  ctx        : { project_uuid: string; project_name: string; api_key: string },
  args       : { user_id: string; user_tag: string },

): Promise<void> {

  // - shared "not blacklisted / not whitelisted" failure copy. spec collapses both states because the -\\
  // -  operator's recovery is the same: nothing to do.                                                 -\\
  const __fail_reply = component.build_message({
    components: [
      component.container({
        accent_color: component.accent.danger,
        components  : [
          component.text(`## Failed to Unblacklist user!\nIt seems <@${args.user_id}> isn't blacklisted, or hasn't been whitelisted in project \`${ctx.project_name}\` yet.`),
        ],
      }),
    ],
  })

  try {

    const __r = await aegis.user_unban(ctx.api_key, ctx.project_uuid, args.user_id)

    if (__r.already) {
      await interaction.editReply(__fail_reply)
      return
    }

    // - deep-link to the panel message so clicking jumps straight to the panel buttons. -\\
    const __panels     = await panels_for_project(interaction.guildId!, ctx.project_uuid).catch(() => [])
    const __panel_link = __panels[0]
      ? panel_link(__panels[0])
      : 'the panel channel'

    // - public-side: post via channel.send (NOT interaction.followUp) so the message isn't tied to    -\\
    // -  the interaction's webhook lifecycle — followUp + deleteReply could race and nuke the public  -\\
    // -  message. green accent for the "you're back" signal. mention pings the target intentionally —  -\\
    // -  they'll want to know access is restored.                                                       -\\
    // -  type guard: TextBasedChannel union includes PartialGroupDMChannel which has no .send. slash   -\\
    // -  is guild-only so this check is defensive.                                                      -\\
    const __ch = interaction.channel
    if (__ch && 'send' in __ch) {
      await __ch.send({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.success,
              components  : [
                component.text(`## <@${args.user_id}> has been unblacklisted!\nYou can use \`${ctx.project_name}\` again. Grab your script via --> ${__panel_link}`),
              ],
            }),
          ],
        }),
      })
    }

    // - admin-side: silently dismiss the deferred ephemeral. -\\
    await interaction.deleteReply().catch(() => { /* deferred reply already gone — non-fatal. */ })

  } catch (err) {
    const __msg  = error.extract_err_msg(err)
    const __code = error.extract_err_code(err)
    error.debug_err('UNBLACKLIST', err)

    // - 404 = no user row at all → folds into the shared fail copy. anything else surfaces the raw msg. -\\
    if (__code === 'NOT_FOUND') {
      await interaction.editReply(__fail_reply)
      return
    }

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [component.text(`## Failed to Unblacklist user!\n- Error: \`${__msg}\``)],
          }),
        ],
      }),
    })
  }

}

export const command: Command = {

  data: new SlashCommandBuilder()
    .setName('unblacklist')
    .setDescription('Lift a /blacklist ban so the user can use the script again')
    .setDMPermission(false)
    .addUserOption(opt =>
      opt
        .setName('user')
        .setDescription('Discord user to unblacklist')
        .setRequired(true),
    ),

  execute: async (interaction: ChatInputCommandInteraction): Promise<void> => {

    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    const target = interaction.options.getUser('user', true)
    const ctx    = await resolve_project_or_pick(interaction)

    if (ctx.ok === 'pick') {
      const __nonce = stash_pending({
        kind         : 'unblacklist',
        user_id      : target.id,
        invoker_id   : interaction.user.id,
        project_names: Object.fromEntries(ctx.projects.map(p => [p.uuid, p.name])),
      })
      await interaction.editReply(render_project_picker(
        { id: target.id, tag: target.tag },
        ctx.projects,
        __nonce,
        'Unblacklist',
      ))
      return
    }

    if (!ctx.ok) { await interaction.editReply(ctx.response); return }

    await action_unblacklist(interaction, ctx, { user_id: target.id, user_tag: target.tag })

  },

}
