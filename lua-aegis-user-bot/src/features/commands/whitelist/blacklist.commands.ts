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

// - /blacklist user [reason] [expire_day] — BAN a Discord user from a project. unlike /un_whitelist  - \\
// -  (which deletes the row outright), /blacklist sets status='banned' so the user stays in the       - \\
// -  registry but can't redeem / use the script anywhere on this project, even with a fresh key.       - \\
// - UX:                                                                                                - \\
// -    success → admin's deferred ephemeral is silently dismissed (deleteReply); only the PUBLIC      - \\
// -                announcement remains. accent color #E91E63 (pink) per spec.                          - \\
// -    failure → ephemeral error to admin (so they can fix). public message is NOT posted.              - \\
// - the new /users/{id}/ban endpoint folds 404 + already-banned into the same failure surface           - \\
// - (already:true on idempotent re-ban), matching the spec's collapsed fail copy.                       - \\

// - hex 0xE91E63 is Material Pink 500. matches the spec's blacklist-success color callout. -\\
const __blacklist_accent = 0xE91E63

/**
 * @description core single-user blacklist action. shared by execute() and project_pick dispatcher.
 *   calls the identifier-flexible /users/{id}/ban endpoint which is idempotent: returns already:true
 *   on a re-ban and 404 NOT_FOUND when the user has no row at all. both cases collapse to the
 *   shared "already blacklisted / not whitelisted" failure copy.
 *
 *   on success the admin's deferred ephemeral is `deleteReply`'d so they don't see any private
 *   confirmation — only the public followUp lands. on failure the ephemeral surfaces the error so
 *   the admin knows what to fix.
 * @param {RepliableInteraction} interaction
 * @param {{ project_uuid: string; project_name: string; api_key: string }} ctx
 * @param {{ user_id: string; user_tag: string; ban_reason?: string; expire_days?: number }} args
 * @returns {Promise<void>}
 */
export async function action_blacklist(

  interaction: RepliableInteraction,
  ctx        : { project_uuid: string; project_name: string; api_key: string },
  args       : { user_id: string; user_tag: string; ban_reason?: string; expire_days?: number },

): Promise<void> {

  // - shared "already blacklisted / not whitelisted" failure copy. spec collapses both states into one  -\\
  // -  ephemeral message because the operator's recovery is the same: nothing to do.                    -\\
  const __fail_reply = component.build_message({
    components: [
      component.container({
        accent_color: component.accent.danger,
        components  : [
          component.text(`## Failed to Blacklist user!\nIt seems <@${args.user_id}> is already blacklisted, or hasn't been whitelisted in project \`${ctx.project_name}\` yet.`),
        ],
      }),
    ],
  })

  // - convert expire_days → ban_until unix-seconds (now + days * 86400). undefined = permanent ban. -\\
  const __ban_until = args.expire_days !== undefined && args.expire_days > 0
    ? Math.floor(Date.now() / 1000) + args.expire_days * 86400
    : undefined

  try {

    const __r = await aegis.user_ban(ctx.api_key, ctx.project_uuid, args.user_id, {
      ban_reason: args.ban_reason,
      ban_until : __ban_until,
    })

    if (__r.already) {
      await interaction.editReply(__fail_reply)
      return
    }

    // - panels_for_project drives BOTH the deep-link below AND the buyer-role strip below: every panel -\\
    // -  for this project may have its own buyer_role_id, and we want to remove all of them from the    -\\
    // -  target so the ban actually shows in their role list (not just on the dashboard side).           -\\
    const __panels     = await panels_for_project(interaction.guildId!, ctx.project_uuid).catch(() => [])
    const __panel_link = __panels[0]
      ? panel_link(__panels[0])
      : 'the panel channel'

    // - strip every distinct buyer_role this project's panels assign. best-effort: catch missing-role / -\\
    // -  permission errors per role so a half-successful purge still completes the rest. the target may  -\\
    // -  also have left the guild, in which case fetch returns null and we skip silently.                -\\
    const __buyer_role_ids = Array.from(new Set(
      __panels.map(p => p.buyer_role_id).filter((id): id is string => typeof id === 'string' && id.length > 0),
    ))
    if (__buyer_role_ids.length > 0 && interaction.guild) {
      const __member = await interaction.guild.members.fetch(args.user_id).catch(() => null)
      if (__member) {
        for (const __role_id of __buyer_role_ids) {
          if (__member.roles.cache.has(__role_id)) {
            await __member.roles.remove(__role_id, 'lua-aegis: /blacklist auto-strip buyer role').catch(e =>
              error.debug_err('BLACKLIST_ROLE_STRIP', e),
            )
          }
        }
      }
    }

    // - public-side: post via channel.send (NOT interaction.followUp) so the message isn't tied to    -\\
    // -  the interaction's webhook lifecycle. previously followUp + deleteReply could race and nuke   -\\
    // -  the public message; channel.send keeps the announcement independent.                          -\\
    // -  accent_color = #E91E63 (Material Pink). target gets pinged intentionally — single-user mod    -\\
    // -  actions should reach the recipient.                                                            -\\
    // -  type guard: discord.js's TextBasedChannel union includes PartialGroupDMChannel which has no   -\\
    // -  .send. slash command is guild-only (setDMPermission false), so this check is defensive.        -\\
    const __ch = interaction.channel
    if (__ch && 'send' in __ch) {
      await __ch.send({
        ...component.build_message({
          components: [
            component.container({
              accent_color: __blacklist_accent,
              components  : [
                component.text(`## <@${args.user_id}> has been blacklisted!\nYou've been blacklisted from project \`${ctx.project_name}\`. If you want to know why, click **Get Stats** in --> ${__panel_link}`),
              ],
            }),
          ],
        }),
      })
    }

    // - admin-side: silently dismiss the deferred ephemeral. failure paths re-use editReply so admins -\\
    // -  still see what went wrong.                                                                    -\\
    await interaction.deleteReply().catch(() => { /* deferred reply already gone — non-fatal. */ })

  } catch (err) {
    const __msg  = error.extract_err_msg(err)
    const __code = error.extract_err_code(err)
    error.debug_err('BLACKLIST', err)

    // - 404 here is the racy "row vanished mid-flight" path; collapse to the same fail copy. anything  -\\
    // -  else falls through to the raw error so the operator can debug.                                 -\\
    if (__code === 'NOT_FOUND') {
      await interaction.editReply(__fail_reply)
      return
    }

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [component.text(`## Failed to Blacklist user!\n- Error: \`${__msg}\``)],
          }),
        ],
      }),
    })
  }

}

export const command: Command = {

  data: new SlashCommandBuilder()
    .setName('blacklist')
    .setDescription('Permanently ban a Discord user from a project (use /un_whitelist for non-ban removal)')
    .setDMPermission(false)
    .addUserOption(opt =>
      opt
        .setName('user')
        .setDescription('Discord user to blacklist')
        .setRequired(true),
    )
    .addStringOption(opt =>
      opt
        .setName('reason')
        .setDescription('Why are they being blacklisted? (shown via Get Stats)')
        .setMaxLength(256)
        .setRequired(false),
    )
    .addIntegerOption(opt =>
      opt
        .setName('expire_day')
        .setDescription('Days until the ban auto-expires (omit = permanent)')
        .setMinValue(1)
        .setMaxValue(3650)
        .setRequired(false),
    ),

  execute: async (interaction: ChatInputCommandInteraction): Promise<void> => {

    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    const target       = interaction.options.getUser('user', true)
    const __ban_reason = interaction.options.getString('reason')      ?? undefined
    const __expire     = interaction.options.getInteger('expire_day') ?? undefined
    const ctx          = await resolve_project_or_pick(interaction)

    if (ctx.ok === 'pick') {
      const __nonce = stash_pending({
        kind         : 'blacklist',
        user_id      : target.id,
        invoker_id   : interaction.user.id,
        ban_reason   : __ban_reason,
        expire_days  : __expire,
        project_names: Object.fromEntries(ctx.projects.map(p => [p.uuid, p.name])),
      })
      await interaction.editReply(render_project_picker(
        { id: target.id, tag: target.tag },
        ctx.projects,
        __nonce,
        'Blacklist',
      ))
      return
    }

    if (!ctx.ok) { await interaction.editReply(ctx.response); return }

    await action_blacklist(interaction, ctx, {
      user_id    : target.id,
      user_tag   : target.tag,
      ban_reason : __ban_reason,
      expire_days: __expire,
    })

  },

}
