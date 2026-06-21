import {
  ChatInputCommandInteraction,
  MessageFlags,
  RepliableInteraction,
  SlashCommandBuilder,
}                                                            from 'discord.js'
import { Command }                                            from '@type/command'
import { component, error, rate_limit, roles }                from '@utils'
import { resolve_project_or_pick }                            from '@utils/permissions'
import { panels_for_project }                                 from '@managers/guild_panels.manager'
import { panel_link }                                         from '@utils/panel_message_render'
import { render_project_picker }                              from '@utils/project_picker_render'
import { stash_pending }                                      from '@utils/project_pending_action'
import * as aegis                                             from '@integrations/api/lua_aegis.api'

// - /whitelist user [expire_day] [user_note] — generate a key bound to a Discord user, scoped to one - \\
// - project. multi-project guilds without a single auto-pickable project get the interactive picker   - \\
// - dropdown (action args are stashed in the pending-action cache while the user picks).               - \\
// - UX: per spec, no DM and no public key reveal. the success path posts a PUBLIC announcement that   - \\
// - mentions the user + links to the panel channel where they click "Redeem Key" / "Get Script". the  - \\
// - admin's ephemeral defer gets a small confirmation so they know the public post landed.             - \\

/**
 * @description core single-user whitelist action. shared by execute() and project_pick dispatcher.
 *   posts via aegis.users_post_single, edits the ephemeral admin reply with a confirmation, and
 *   sends a PUBLIC followUp announcing the whitelist + linking to the panel channel.
 * @param {RepliableInteraction} interaction
 * @param {{ project_uuid: string; project_name: string; api_key: string }} ctx
 * @param {{ user_id: string; user_tag: string; expire_days?: number; user_note?: string }} args
 * @returns {Promise<void>}
 */
export async function action_whitelist_one(

  interaction: RepliableInteraction,
  ctx        : { project_uuid: string; project_name: string; api_key: string },
  args       : { user_id: string; user_tag: string; expire_days?: number; user_note?: string },

): Promise<void> {

  try {

    await aegis.users_post_single(ctx.api_key, ctx.project_uuid, {
      discord_id : args.user_id,
      note       : args.user_note,
      expire_time: args.expire_days !== undefined ? `+${args.expire_days}d` : undefined,
    })

    // - resolve a panel for this project so the public message can deep-link to its message. there's  -\\
    // -  always at least one panel here (the resolver filters projects to panel-bound ones), but we    -\\
    // -  guard defensively in case the panel was deleted mid-flight. panel_link returns the message   -\\
    // -  URL when message_id is set, falling back to a channel mention if the post failed mid-setup.   -\\
    const __panels       = await panels_for_project(interaction.guildId!, ctx.project_uuid).catch(() => [])
    const __panel_link   = __panels[0]
      ? panel_link(__panels[0])
      : 'the panel channel'

    // - admin-side: brief ephemeral confirmation. heading + one-line body, no trailing "announcement -\\
    // -  posted" sentence — admin can see the public message land in the channel themselves.           -\\
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.success,
            components  : [
              component.text(`## Whitelisted!\n<@${args.user_id}> can now use \`${ctx.project_name}\`.`),
            ],
          }),
        ],
      }),
    })

    // - public-side: post via channel.send (NOT interaction.followUp) so the announcement isn't tied -\\
    // -  to the interaction's webhook lifecycle — matches the /blacklist + /unblacklist convention.   -\\
    // -  no key, no expiry — the user retrieves their key via the panel's Get Script button.           -\\
    // -  type guard: discord.js's TextBasedChannel union includes PartialGroupDMChannel which has no   -\\
    // -  .send. slash command is guild-only (setDMPermission false), so this check is defensive.        -\\
    const __ch = interaction.channel
    if (__ch && 'send' in __ch) {
      await __ch.send({
        ...component.build_message({
          components: [
            component.container({
              components: [
                component.text(`## <@${args.user_id}> You've been whitelisted!\nYou can access the script via --> ${__panel_link}`),
              ],
            }),
          ],
        }),
      })
    }

    // - auto-grant buyer role when any panel for this project has the toggle on. best-effort: reuse the -\\
    // -  panels we already fetched; role failures are logged, never surfaced to the admin.              -\\
    await roles.sync_buyer_roles(interaction, ctx.project_uuid, args.user_id, 'add', { panels: __panels })

  } catch (err) {
    const __msg  = error.extract_err_msg(err)
    const __code = error.extract_err_code(err)
    error.debug_err('WHITELIST', err)

    // - ALREADY_HAS_KEY: surface a Section with an "Edit User" accessory so the admin can extend the  -\\
    // -  expiry / change the note inline without re-running another command. button click opens the    -\\
    // -  wl_edit modal (handled in whitelist/buttons + whitelist/modals).                               -\\
    if (__code === 'ALREADY_HAS_KEY') {
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              components: [
                component.section({
                  content: [
                    '## Failed to Whitelist!',
                    `This user is already whitelisted in this project. Press **Edit User** to update their expiry or note.`,
                  ],
                  accessory: component.secondary_button('Edit User', `wl:edit:${args.user_id}:${ctx.project_uuid}`),
                }),
              ],
            }),
          ],
        }),
      })
      return
    }

    // - other failure modes: plain danger container with code-aware copy. NO_SCRIPTS = project mis-     -\\
    // -  configuration; default = pass through the raw error message.                                   -\\
    const __body = __code === 'NO_SCRIPTS'
      ? [
          '## Failed to Whitelist!',
          `\`${ctx.project_name}\` has no scripts yet. Add a script on the dashboard before whitelisting users.`,
        ]
      : [
          '## Failed to Whitelist!',
          `- Error: \`${__msg}\``,
        ]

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
    .setName('whitelist')
    .setDescription('Generate a fresh key bound to a Discord user')
    .setDMPermission(false)
    .addUserOption(opt =>
      opt
        .setName('user')
        .setDescription('Discord user to whitelist')
        .setRequired(true),
    )
    .addIntegerOption(opt =>
      opt
        .setName('expire_day')
        .setDescription('Days until the key expires (omit = permanent)')
        .setMinValue(1)
        .setMaxValue(3650)
        .setRequired(false),
    )
    .addStringOption(opt =>
      opt
        .setName('user_note')
        .setDescription('Optional note saved with the key (admin-visible)')
        .setMaxLength(256)
        .setRequired(false),
    ),

  execute: async (interaction: ChatInputCommandInteraction): Promise<void> => {

    // - per-user rate-limit: 5 calls / 60s. blocks command spam that would otherwise burn through    - \\
    // - plan key quota or hammer the dashboard /api/v3/projects/.../users endpoint. dashboard has    - \\
    // - its own server-side limiter as the authoritative ceiling — this is a bot-side guard so       - \\
    // - users get a friendly retry message instead of seeing the dashboard's 429.                     - \\
    const __rl = rate_limit.check(`whitelist:${interaction.user.id}`, 60_000, 5)
    if (!__rl.allowed) {
      await interaction.reply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.warning,
              components  : [
                component.text(`## Slow down\nYou've used \`/whitelist\` too many times in a row. Try again in ${__rl.retry_after_s}s.`),
              ],
            }),
          ],
        }),
        flags: MessageFlags.Ephemeral,
      })
      return
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    const target      = interaction.options.getUser('user', true)
    const expire_days = interaction.options.getInteger('expire_day') ?? undefined
    const user_note   = interaction.options.getString('user_note')   ?? undefined

    const ctx = await resolve_project_or_pick(interaction)

    if (ctx.ok === 'pick') {
      const __nonce = stash_pending({
        kind         : 'whitelist',
        user_id      : target.id,
        invoker_id   : interaction.user.id,
        expire_days,
        user_note,
        project_names: Object.fromEntries(ctx.projects.map(p => [p.uuid, p.name])),
      })
      await interaction.editReply(render_project_picker(
        { id: target.id, tag: target.tag },
        ctx.projects,
        __nonce,
        'Whitelist',
      ))
      return
    }

    if (!ctx.ok) { await interaction.editReply(ctx.response); return }

    await action_whitelist_one(interaction, ctx, {
      user_id    : target.id,
      user_tag   : target.tag,
      expire_days,
      user_note,
    })

  },

}
