import { ChatInputCommandInteraction } from 'discord.js'
import * as component                  from '@utils/components'
import * as error                      from '@utils/error'
import { theme }                       from '@utils/theme'
import { log_error }                   from '@utils/error_logger'

// - shared reply helpers — the single place that hands a Component V2 payload to discord.js, and the - \\
// - standard error reply used by every command. message shapes are unchanged from the inline versions. - \\

/**
 * @description send a built Component V2 payload as the deferred ephemeral reply
 * @param {ChatInputCommandInteraction} interaction
 * @param {component.message_payload} payload
 * @returns {Promise<void>}
 */
export async function edit_panel(interaction: ChatInputCommandInteraction, payload: component.message_payload): Promise<void> {

  await interaction.editReply(payload)

}

/**
 * @description standard failure reply: report the error via log_error, then show the red error
 *   container (`## <title>` + `- Error: \`<msg>\``) — identical to the previous inline error replies.
 * @param {ChatInputCommandInteraction} interaction
 * @param {string} title - user-facing failure title, also used as the log context label
 * @param {unknown} err
 * @returns {Promise<void>}
 */
export async function reply_error(interaction: ChatInputCommandInteraction, title: string, err: unknown): Promise<void> {

  const msg = error.extract_err_msg(err)

  await log_error(interaction.client, err instanceof Error ? err : new Error(msg), title, {
    user_id : interaction.user.id,
    guild_id: interaction.guildId ?? undefined,
    command : interaction.commandName,
  })

  await edit_panel(interaction, component.build_message({
    components: [
      component.container([component.text([`## ${title}`, `- Error: \`${msg}\``])], { accent_color: theme.err }),
    ],
  }))

}
