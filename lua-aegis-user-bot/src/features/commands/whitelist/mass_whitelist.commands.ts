import {
  ChatInputCommandInteraction,
  GuildMember,
  MessageFlags,
  RepliableInteraction,
  Role,
  SlashCommandBuilder,
}                                                                              from 'discord.js'
import { Command }                                from '@type/command'
import { component, error, roles }                from '@utils'
import { resolve_project_or_pick }                from '@utils/permissions'
import { panels_for_project }                     from '@managers/guild_panels.manager'
import { panel_link }                             from '@utils/panel_message_render'
import { render_project_picker }                  from '@utils/project_picker_render'
import { stash_pending }                          from '@utils/project_pending_action'
import * as aegis                                 from '@integrations/api/lua_aegis.api'

// - /mass_whitelist role [expire_day] [user_note] — whitelist every member of a Discord role on one - \\
// - project. multi-project guilds get the interactive picker; the snapshotted member list is stashed - \\
// - in the pending-action cache so the picker dispatcher doesn't re-fetch the guild on click.        - \\
// - UX: same spec as /whitelist — no per-user DMs, no key in chat. admin gets ephemeral confirmation - \\
// - with the keys-generated/skipped counts; the channel gets a public role-mention announcement       - \\
// - with a deep-link to the panel channel where members redeem + Get Script.                          - \\
// - no client-side role-size cap. dashboard's POST /users caps at 100 per request, so for large       - \\
// - roles we chunk into 100-member batches and merge the generated/skipped arrays. members already    - \\
// - whitelisted come back in `skipped` (the dashboard's idempotency contract) — they're counted but    - \\
// - never re-charged a fresh key.                                                                      - \\

// - matches v3.users_unified.controller's __max_mass schema cap. one batch ≈ one round-trip; on a    - \\
// -  500-member role we make 5 sequential calls. parallel calls would race the per-account 1-disc-    - \\
// -  per-project unique constraint and produce nondeterministic skipped sets, so we go sequential.    - \\
const __batch_size = 100

/**
 * @description core mass-whitelist action. shared by execute() and project_pick dispatcher.
 *   chunks member_ids into 100-id batches against POST /users (server-side cap), calls them
 *   sequentially, and merges the per-batch generated/skipped arrays. admin gets an ephemeral
 *   confirmation with the totals; channel gets a PUBLIC role-mention announcement linking to the
 *   panel channel. no per-user DMs — buyers fetch their key on demand via Get Script.
 * @param {RepliableInteraction} interaction
 * @param {{ project_uuid: string; project_name: string; api_key: string }} ctx
 * @param {{ role_id: string; role_name: string; member_ids: string[]; expire_days?: number; user_note?: string }} args
 * @returns {Promise<void>}
 */
export async function action_mass_whitelist(

  interaction: RepliableInteraction,
  ctx        : { project_uuid: string; project_name: string; api_key: string },
  args       : { role_id: string; role_name: string; member_ids: string[]; expire_days?: number; user_note?: string },

): Promise<void> {

  try {

    // - chunk + merge. each batch fires sequentially to avoid colliding on the dashboard's 1-disc -\\
    // -  -per-project unique constraint when a member happens to span chunk boundaries (shouldn't  -\\
    // -  happen since we dedupe upstream, but defensive). on partial failure mid-batch we still    -\\
    // -  surface what landed before the throw — an error in batch K leaves batches 0..K-1 in DB.    -\\
    let __generated = 0
    let __skipped   = 0

    for (let i = 0; i < args.member_ids.length; i += __batch_size) {
      const __chunk = args.member_ids.slice(i, i + __batch_size)
      const __r     = await aegis.users_post_bulk(ctx.api_key, ctx.project_uuid, {
        discord_ids: __chunk,
        note       : args.user_note,
        expire_time: args.expire_days !== undefined ? `+${args.expire_days}d` : undefined,
      })
      __generated += __r.generated.length
      __skipped   += __r.skipped.length
    }

    // - resolve a deep-link to the panel message for the public announcement. panel_link emits the    -\\
    // -  Discord message URL when message_id is set, falling back to a channel mention otherwise.     -\\
    const __panels     = await panels_for_project(interaction.guildId!, ctx.project_uuid).catch(() => [])
    const __panel_link = __panels[0]
      ? panel_link(__panels[0])
      : 'the panel channel'

    const __skipped_line = __skipped > 0
      ? `- Skipped: \`${__skipped}\` (already whitelisted or invalid)`
      : ''

    // - admin-side: ephemeral with the generated/skipped totals so the operator knows what landed.  -\\
    // -  keys are NOT shown — buyers click Get Script in the panel channel. dropped the trailing     -\\
    // -  "Public announcement posted" sentence; admin sees the public message in the channel.        -\\
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.success,
            components  : [
              component.text(`## Mass Whitelisted!\n<@&${args.role_id}> members are now part of \`${ctx.project_name}\`.`),
              component.divider(),
              component.text([
                `- Members   : \`${args.member_ids.length}\` (\`${Math.ceil(args.member_ids.length / __batch_size)}\` batch(es))`,
                `- Generated : \`${__generated}\` key(s)`,
                __skipped_line,
                args.expire_days ? `- Expires   : \`${args.expire_days} day(s)\` from now` : '- Expires   : never',
              ].filter(Boolean) as string[]),
            ],
          }),
        ],
      }),
    })

    // - public-side: role-mention announcement with the panel-channel deep link. no per-user pings   -\\
    // -  to avoid notification spam on big roles.                                                     -\\
    await interaction.followUp({
      ...component.build_message({
        components: [
          component.container({
            components: [
              component.text(`## <@&${args.role_id}> have been whitelisted!\n**${__generated}** members can access the script via --> ${__panel_link}`),
            ],
          }),
        ],
      }),
      // - Discord pings every member of the role by default; suppress that since the role might be   -\\
      // -  hundreds of members deep. the role still shows as a styled mention in the message body.    -\\
      allowedMentions: { parse: [] },
    })

    // - auto-grant buyer role to every targeted member when the toggle is on. fire-and-forget: a big  -\\
    // -  role means many role edits — don't block the already-sent reply on it (discord.js queues +   -\\
    // -  rate-limits internally; the helper logs per-role failures).                                   -\\
    void roles.sync_buyer_roles(interaction, ctx.project_uuid, args.member_ids, 'add', { panels: __panels })
      .catch((e) => error.debug_err('MASS_WHITELIST_ROLE_SYNC', e))

  } catch (err) {
    const __msg  = error.extract_err_msg(err)
    const __code = error.extract_err_code(err)
    error.debug_err('MASS_WHITELIST', err)

    // - bulk endpoint partial-successes via the `skipped` array — it doesn't throw on per-member       -\\
    // -  ALREADY_HAS_KEY. anything that lands here is a request-wide failure (auth, NO_SCRIPTS, etc.). -\\
    const __body = __code === 'NO_SCRIPTS'
      ? [
          '## Failed to Mass Whitelist!',
          `\`${ctx.project_name}\` has no scripts yet. Add a script on the dashboard before whitelisting users.`,
        ]
      : [
          '## Failed to Mass Whitelist!',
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
    .setName('mass_whitelist')
    .setDescription('Whitelist every member of a Discord role at once')
    .setDMPermission(false)
    .addRoleOption(opt =>
      opt
        .setName('role')
        .setDescription('Role whose members get whitelisted')
        .setRequired(true),
    )
    .addIntegerOption(opt =>
      opt
        .setName('expire_day')
        .setDescription('Days until each key expires (omit = permanent)')
        .setMinValue(1)
        .setMaxValue(3650)
        .setRequired(false),
    )
    .addStringOption(opt =>
      opt
        .setName('user_note')
        .setDescription('Optional note saved with each key')
        .setMaxLength(256)
        .setRequired(false),
    ),

  execute: async (interaction: ChatInputCommandInteraction): Promise<void> => {

    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    const role        = interaction.options.getRole('role', true) as Role
    const expire_days = interaction.options.getInteger('expire_day') ?? undefined
    const user_note   = interaction.options.getString('user_note')   ?? undefined

    // - resolve the role's member list FIRST — same pre-flight as the legacy command. caching the snap- -\\
    // -  shot in pending_action means the picker dispatcher doesn't re-fetch the guild after the click. -\\
    let __members: string[]
    try {
      const guild = interaction.guild!
      const all   = await guild.members.fetch()
      __members   = all.filter((m: GuildMember) => m.roles.cache.has(role.id) && !m.user.bot).map(m => m.user.id)
    } catch (err) {
      const msg = error.extract_err_msg(err)
      error.debug_err('MASS_WHITELIST_FETCH', err)
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.danger,
              components  : [component.text(`Could not fetch members for role ${role.name}: \`${msg}\``)],
            }),
          ],
        }),
      })
      return
    }

    if (__members.length === 0) {
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.warning,
              components  : [component.text(`Role **${role.name}** has no non-bot members.`)],
            }),
          ],
        }),
      })
      return
    }

    const ctx = await resolve_project_or_pick(interaction)

    if (ctx.ok === 'pick') {
      const __nonce = stash_pending({
        kind         : 'mass_whitelist',
        // - mass_whitelist's "user" slot is unused on the action side; we re-purpose it for the invoker  -\\
        // -  so picker_render still has something to label the heading with. the action helper reads     -\\
        // -  role_id / member_ids from the dedicated fields below, not from user_id.                      -\\
        user_id      : interaction.user.id,
        invoker_id   : interaction.user.id,
        expire_days,
        user_note,
        role_id      : role.id,
        role_name    : role.name,
        member_ids   : __members,
        project_names: Object.fromEntries(ctx.projects.map(p => [p.uuid, p.name])),
      })
      await interaction.editReply(render_project_picker(
        { id: interaction.user.id, tag: role.name },
        ctx.projects,
        __nonce,
        `Mass whitelist ${role.name}`,
      ))
      return
    }

    if (!ctx.ok) { await interaction.editReply(ctx.response); return }

    await action_mass_whitelist(interaction, ctx, {
      role_id    : role.id,
      role_name  : role.name,
      member_ids : __members,
      expire_days,
      user_note,
    })

  },

}
