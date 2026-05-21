import { ModalSubmitInteraction, MessageFlags }                from 'discord.js'
import { register_modal }                                     from '@discord/registry'
import { component, error }                                   from '@utils'
import { resolve_project_for_button }                         from '@utils/permissions'
import * as aegis                                             from '@integrations/api/lua_aegis.api'

// - modal handler for the per-session message-toast flow.                                            - \\
// - custom_id: s:ms:<project_uuid>:<session_id>:<discord_id> — set by session.button.ts s:m: handler. - \\
// - submit posts the toast via aegis.session_message. UX rule: when triggered from a message          - \\
// - component (the session detail view), we NEVER edit the original — we deferUpdate to ack and       - \\
// - send a fresh ephemeral followUp with the toast confirmation / failure notice. this preserves the  - \\
// - detail view buttons so the operator can act again without re-opening the picker.                  - \\
// - when triggered outside a message component (defensive — modal flow is always from a button), we   - \\
// - fall back to deferReply + editReply with the same confirmation.                                   - \\

interface __parsed_id {
  project_uuid: string
  session_id  : string
  discord_id  : string
}

/**
 * @description parse `s:ms:<project_uuid>:<session_id>:<discord_id>` from the modal custom_id.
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

register_modal('s:ms:', async (interaction: ModalSubmitInteraction) => {

  const __from_message = interaction.isFromMessage()

  // - acknowledge differently depending on origin: from a message component → deferUpdate so we can - \\
  // -  edit the original ephemeral list/detail in place; from elsewhere → fresh ephemeral reply.     - \\
  if (__from_message) {
    await interaction.deferUpdate()
  } else {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral })
  }

  // - reply helper: from a message component → fresh ephemeral followUp (original detail view stays - \\
  // -  intact). otherwise → editReply on the standalone deferred reply.                               - \\
  // - flags must OR Ephemeral (64) with the Component V2 marker (32768) build_message already sets;   - \\
  // -  overwriting strips the V2 flag and the body renders as legacy plaintext.                        - \\
  const __reply = (payload: ReturnType<typeof component.build_message>) => __from_message
    ? interaction.followUp({ ...payload, flags: (payload.flags ?? 0) | MessageFlags.Ephemeral })
    : interaction.editReply(payload)

  const __p = __parse(interaction.customId)
  if (!__p) {
    await __reply(component.build_message({
      components: [
        component.container({
          components: [component.text('This modal is from an older message. Run `/view_session` again to refresh.')],
        }),
      ],
    }))
    return
  }

  const ctx = await resolve_project_for_button(interaction, __p.project_uuid)
  if (!ctx.ok) {
    // - ctx.reply is already a fully-built message payload from resolve_project_for_button. -\\
    await __reply(ctx.reply)
    return
  }

  const __toast = interaction.fields.getTextInputValue('toast_text').trim()

  try {

    const r = await aegis.session_message(ctx.api_key, ctx.project_uuid, __p.session_id, __toast)

    if (!r.queued) {
      // - session expired between modal open and submit. ephemeral notice; original list/detail stays -\\
      // -  so the operator can re-pick a different session without losing context.                     -\\
      await __reply(component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [component.text(`Session \`${__p.session_id.slice(0, 8)}…\` is no longer active — toast was dropped.`)],
          }),
        ],
      }))
      return
    }

    // - success: ephemeral toast confirmation. detail view stays as-is so Shutdown / Message remain. -\\
    await __reply(component.build_message({
      components: [
        component.container({
          components: [component.text(`Toast queued to session \`${__p.session_id.slice(0, 8)}…\` — appears in-game on next heartbeat (~20s).`)],
        }),
      ],
    }))

  } catch (err) {
    const msg = error.extract_err_msg(err)
    error.debug_err('SESSION_MODAL_MS', err)
    await __reply(component.build_message({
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
    }))
  }

})
