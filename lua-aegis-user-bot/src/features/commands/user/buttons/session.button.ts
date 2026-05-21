import {
  ActionRowBuilder,
  ButtonInteraction,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
}                                                            from 'discord.js'
import { register_button }                                   from '@discord/registry'
import { component, error }                                  from '@utils'
import { resolve_project_for_button }                        from '@utils/permissions'
import { render_sessions_message }                           from '@utils/sessions_render'
import { render_session_detail }                             from '@utils/session_detail_render'
import * as aegis                                            from '@integrations/api/lua_aegis.api'

// - per-session button handlers. custom_id format: s:<action>:<project_uuid>:<session_id>:<discord_id>. - \\
// -   k  → initial Shutdown click. swaps the reply to a single-session confirm panel; no API call yet.   - \\
// -   kc → Confirm Kill. calls aegis.session_shutdown; branches on shutdown:false (already gone);        - \\
// -          on success refreshes back to the select-menu list (the killed session is gone now).         - \\
// -   c  → Cancel from the confirm step. re-renders the detail view of the same session.                 - \\
// -   m  → Message click. opens modal s:ms:<project>:<session>:<discord>.                                  - \\

interface __parsed_id {
  project_uuid: string
  session_id  : string
  discord_id  : string
}

/**
 * @description parse `s:<action>:<project_uuid>:<session_id>:<discord_id>` into its 3 trailing parts.
 *   returns null when the id is malformed (e.g., a stale button from an older bot version).
 * @param {string} custom_id
 * @returns {__parsed_id | null}
 */
function __parse(custom_id: string): __parsed_id | null {

  const parts = custom_id.split(':')
  if (parts.length < 5) return null
  const __project_uuid = parts[2]
  const __session_id   = parts[3]
  const __discord_id   = parts[4]
  if (!__project_uuid || !__session_id || !__discord_id) return null
  return { project_uuid: __project_uuid, session_id: __session_id, discord_id: __discord_id }

}

/**
 * @description payload shown when __parse returns null. shared by every handler in this file.
 * @returns {ReturnType<typeof component.build_message>}
 */
function __outdated_reply(): ReturnType<typeof component.build_message> {

  return component.build_message({
    components: [
      component.container({
        components: [component.text('This control is from an older message. Run `/view_session` again to refresh.')],
      }),
    ],
  })

}

/**
 * @description re-fetch sessions for the target + render the full select-menu list. used by Confirm
 *   Kill (post-success / post-stale) where the session is gone and the user should land back on the
 *   list. on fetch error returns a danger payload instead.
 * @param {ButtonInteraction} interaction
 * @param {__parsed_id}       parsed
 * @param {Awaited<ReturnType<typeof resolve_project_for_button>>} ctx - already-resolved project ctx
 * @returns {Promise<ReturnType<typeof component.build_message>>}
 */
async function __refresh_list(

  interaction: ButtonInteraction,
  parsed     : __parsed_id,
  ctx        : Extract<Awaited<ReturnType<typeof resolve_project_for_button>>, { ok: true }>,

): Promise<ReturnType<typeof component.build_message>> {

  try {

    const list      = await aegis.user_sessions(ctx.api_key, ctx.project_uuid, parsed.discord_id)
    const __target  = await interaction.client.users.fetch(parsed.discord_id).catch(() => null)
    return render_sessions_message(
      { id: parsed.discord_id, tag: __target?.tag ?? parsed.discord_id },
      { uuid: ctx.project_uuid, name: ctx.project_name },
      list.sessions,
    )

  } catch (err) {
    error.debug_err('SESSION_BUTTON_REFRESH_LIST', err)
    return component.build_message({
      components: [
        component.container({
          accent_color: component.accent.danger,
          components  : [component.text(`Refresh failed: \`${error.extract_err_msg(err)}\``)],
        }),
      ],
    })
  }

}

/**
 * @description re-fetch sessions for the target, find the matching session_id, and render the
 *   detail view. used by Cancel (back to detail) and modal-submit refresh (still on same session).
 *   if the session has expired between render and refresh, returns the select-menu list with a
 *   "session no longer active" warning.
 * @param {ButtonInteraction} interaction
 * @param {__parsed_id}       parsed
 * @param {Awaited<ReturnType<typeof resolve_project_for_button>>} ctx
 * @returns {Promise<ReturnType<typeof component.build_message>>}
 */
async function __refresh_detail(

  interaction: ButtonInteraction,
  parsed     : __parsed_id,
  ctx        : Extract<Awaited<ReturnType<typeof resolve_project_for_button>>, { ok: true }>,

): Promise<ReturnType<typeof component.build_message>> {

  try {

    const list     = await aegis.user_sessions(ctx.api_key, ctx.project_uuid, parsed.discord_id)
    const __target = await interaction.client.users.fetch(parsed.discord_id).catch(() => null)
    const __view   = { id: parsed.discord_id, tag: __target?.tag ?? parsed.discord_id }
    const __proj   = { uuid: ctx.project_uuid, name: ctx.project_name }
    const __chosen = list.sessions.find(s => s.session_id === parsed.session_id)

    if (!__chosen) {
      const __list = render_sessions_message(__view, __proj, list.sessions)
      return component.build_message({
        components: [
          component.container({
            components: [component.text(`Session \`${parsed.session_id.slice(0, 8)}…\` is no longer active.`)],
          }),
          ...__list.components,
        ],
      })
    }

    return render_session_detail(__view, __proj, __chosen)

  } catch (err) {
    error.debug_err('SESSION_BUTTON_REFRESH_DETAIL', err)
    return component.build_message({
      components: [
        component.container({
          accent_color: component.accent.danger,
          components  : [component.text(`Refresh failed: \`${error.extract_err_msg(err)}\``)],
        }),
      ],
    })
  }

}

// !!! 1. SHUTDOWN — initial click → confirm step, no API call yet !!! \\

register_button('s:k:', async (interaction: ButtonInteraction) => {

  await interaction.deferUpdate()

  const __p = __parse(interaction.customId)
  if (!__p) { await interaction.editReply(__outdated_reply()); return }

  const ctx = await resolve_project_for_button(interaction, __p.project_uuid)
  if (!ctx.ok) { await interaction.editReply(ctx.reply); return }

  const __cid = (action: string) => `s:${action}:${__p.project_uuid}:${__p.session_id}:${__p.discord_id}`

  await interaction.editReply({
    ...component.build_message({
      components: [
        component.container({
          components: [
            component.text('## Confirm Shutdown'),
            component.divider(),
            component.text([
              `Target : <@${__p.discord_id}>`,
              `Session: \`${__p.session_id}\``,
              `Project: \`${ctx.project_name}\``,
            ]),
            component.divider(),
            component.text('This terminates on the session\'s next heartbeat (~20s). Other sessions for this user are NOT affected.'),
            component.action_row(
              component.danger_button   ('Confirm Shutdown', __cid('kc')),
              component.secondary_button('Cancel',           __cid('c')),
            ),
          ],
        }),
      ],
    }),
  })

})

// !!! 2. CONFIRM SHUTDOWN — actually shut down + refresh to list !!! \\

register_button('s:kc:', async (interaction: ButtonInteraction) => {

  await interaction.deferUpdate()

  const __p = __parse(interaction.customId)
  if (!__p) { await interaction.editReply(__outdated_reply()); return }

  const ctx = await resolve_project_for_button(interaction, __p.project_uuid)
  if (!ctx.ok) { await interaction.editReply(ctx.reply); return }

  try {

    const r = await aegis.session_shutdown(ctx.api_key, ctx.project_uuid, __p.session_id)

    if (!r.shutdown) {
      const refreshed = await __refresh_list(interaction, __p, ctx)
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              components: [component.text(`Session \`${__p.session_id.slice(0, 8)}…\` is already gone. Showing current list.`)],
            }),
            ...refreshed.components,
          ],
        }),
      })
      return
    }

    await interaction.editReply(await __refresh_list(interaction, __p, ctx))

  } catch (err) {
    const msg = error.extract_err_msg(err)
    error.debug_err('SESSION_BUTTON_KC', err)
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

})

// !!! 3. CANCEL — abort the confirm step, return to detail view !!! \\

register_button('s:c:', async (interaction: ButtonInteraction) => {

  await interaction.deferUpdate()

  const __p = __parse(interaction.customId)
  if (!__p) { await interaction.editReply(__outdated_reply()); return }

  const ctx = await resolve_project_for_button(interaction, __p.project_uuid)
  if (!ctx.ok) { await interaction.editReply(ctx.reply); return }

  await interaction.editReply(await __refresh_detail(interaction, __p, ctx))

})

// !!! 4. MESSAGE — open the toast modal !!! \\

register_button('s:m:', async (interaction: ButtonInteraction) => {

  const __p = __parse(interaction.customId)
  if (!__p) {
    await interaction.reply({ ...__outdated_reply(), ephemeral: true })
    return
  }

  const modal = new ModalBuilder()
    .setCustomId(`s:ms:${__p.project_uuid}:${__p.session_id}:${__p.discord_id}`)
    .setTitle('Send Toast Message')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('toast_text')
          .setLabel('Message (max 256 chars)')
          .setStyle(TextInputStyle.Paragraph)
          .setMinLength(1)
          .setMaxLength(256)
          .setPlaceholder('What should the user see in-game?')
          .setRequired(true),
      ),
    )

  await interaction.showModal(modal)

})
