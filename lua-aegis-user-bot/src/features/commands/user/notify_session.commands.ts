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

// - /notify_session user session_id message — direct CLI to toast ONE session by id. multi-project  - \\
// - guilds get the interactive picker dropdown (session_id + message text are held in the pending-   - \\
// - action cache while the user picks).                                                              - \\
// - on queued:false the API drops the toast (session expired between command and dispatch) — surface - \\
// - the warning so the operator knows the message did NOT land.                                      - \\

/**
 * @description core single-session message action. shared by execute() and project_pick dispatcher.
 *   refreshes the sessions list after queueing the toast.
 * @param {RepliableInteraction} interaction
 * @param {{ project_uuid: string; project_name: string; api_key: string }} ctx
 * @param {{ user_id: string; user_tag: string; session_id: string; message_text: string }} args
 * @returns {Promise<void>}
 */
export async function action_notify_one(

  interaction: RepliableInteraction,
  ctx        : { project_uuid: string; project_name: string; api_key: string },
  args       : { user_id: string; user_tag: string; session_id: string; message_text: string },

): Promise<void> {

  try {

    const r = await aegis.session_message(ctx.api_key, ctx.project_uuid, args.session_id, args.message_text)

    if (!r.queued) {
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.warning,
              components  : [
                component.text('## Message Not Queued'),
                component.divider(),
                component.text(`Session \`${args.session_id.slice(0, 8)}…\` is no longer active — toast was dropped. Run \`/view_session\` to refresh.`),
              ],
            }),
          ],
        }),
      })
      return
    }

    const list = await aegis.user_sessions(ctx.api_key, ctx.project_uuid, args.user_id).catch(() => null)

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.success,
            components  : [
              component.text('## Toast Queued'),
              component.divider(),
              component.text([
                `- Target : <@${args.user_id}>`,
                `- Project: \`${ctx.project_name}\``,
                `- Session: \`${args.session_id}\``,
              ]),
              component.text('Toast appears in-game on next heartbeat (~20s).'),
            ],
          }),
          ...(list ? render_sessions_message(
            { id: args.user_id, tag: args.user_tag },
            { uuid: ctx.project_uuid, name: ctx.project_name },
            list.sessions,
          ).components : []),
        ],
      }),
    })

  } catch (err) {
    const msg = error.extract_err_msg(err)
    error.debug_err('NOTIFY_SESSION', err)
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text('## Toast Failed'),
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
    .setName('notify_session')
    .setDescription('Send a toast to ONE specific session for a Discord user (use /message_session to toast all)')
    .setDMPermission(false)
    .addUserOption(opt =>
      opt
        .setName('user')
        .setDescription('Discord user whose session to toast')
        .setRequired(true),
    )
    .addStringOption(opt =>
      opt
        .setName('session_id')
        .setDescription('Specific session id (use the autocomplete suggestions)')
        .setRequired(true)
        .setAutocomplete(true),
    )
    .addStringOption(opt =>
      opt
        .setName('message')
        .setDescription('Toast text (max 256 chars)')
        .setRequired(true)
        .setMaxLength(256),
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
        if (s.session_id.toLowerCase().startsWith(__q)) return true
        if ((s.place_id ?? '').toLowerCase().includes(__q)) return true
        return false
      })

      const __out = __matches.slice(0, 25).map((s, i) => ({
        name : `#${i + 1} — ${s.session_id.slice(0, 12)}… — place ${s.place_id ?? '—'} — ${s.executions}x`.slice(0, 100),
        value: s.session_id,
      }))

      await interaction.respond(__out).catch(() => {})

    } catch (err) {
      error.debug_err('NOTIFY_SESSION_AUTOCOMPLETE', err)
      await interaction.respond([]).catch(() => {})
    }

  },

  execute: async (interaction: ChatInputCommandInteraction): Promise<void> => {

    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    const target       = interaction.options.getUser('user', true)
    const __session_id = interaction.options.getString('session_id', true)
    const __message    = interaction.options.getString('message', true)
    const ctx          = await resolve_project_or_pick(interaction)

    if (ctx.ok === 'pick') {
      const __nonce = stash_pending({
        kind         : 'notify',
        user_id      : target.id,
        invoker_id   : interaction.user.id,
        session_id   : __session_id,
        message_text : __message,
        project_names: Object.fromEntries(ctx.projects.map(p => [p.uuid, p.name])),
      })
      await interaction.editReply(render_project_picker(
        { id: target.id, tag: target.tag },
        ctx.projects,
        __nonce,
        'Toast session',
      ))
      return
    }

    if (!ctx.ok) { await interaction.editReply(ctx.response); return }

    await action_notify_one(interaction, ctx, {
      user_id     : target.id,
      user_tag    : target.tag,
      session_id  : __session_id,
      message_text: __message,
    })

  },

}
