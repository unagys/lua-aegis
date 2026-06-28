import { RepliableInteraction, Client, MessageFlags } from 'discord.js'
import { component, theme, error, log_error }          from '@utils'

// - reply helpers for ticket button/modal/select interactions. the command-side edit_panel/         - \\
// - reply_error only type for ChatInputCommandInteraction, so tickets get their own thin pair.        - \\

// - Component V2 flag (32768) OR'd with Ephemeral - \\
export const __v2_ephemeral = 32768 | MessageFlags.Ephemeral

/**
 * @description send a Component V2 payload ephemerally — editReply when already deferred/replied,
 *   otherwise a fresh ephemeral reply
 * @param {RepliableInteraction} interaction
 * @param {component.message_payload} payload
 * @returns {Promise<void>}
 */
export async function ephemeral(interaction: RepliableInteraction, payload: component.message_payload): Promise<void> {

  if (interaction.deferred || interaction.replied) {
    await interaction.editReply(payload)
  } else {
    await interaction.reply({ ...payload, flags: __v2_ephemeral })
  }

}

/**
 * @description standard ticket failure: log via log_error then show a red error panel ephemerally
 * @param {RepliableInteraction} interaction
 * @param {Client} client
 * @param {string} title - user-facing title + log context label
 * @param {unknown} err
 * @returns {Promise<void>}
 */
export async function fail(interaction: RepliableInteraction, client: Client, title: string, err: unknown): Promise<void> {

  const msg = error.extract_err_msg(err)

  await log_error(client, err instanceof Error ? err : new Error(msg), title, {
    user_id : interaction.user.id,
    guild_id: interaction.guildId ?? undefined,
  })

  await ephemeral(interaction, component.build_message({
    components: [
      component.container([component.text([`## ${title}`, `- Error: \`${msg}\``])], { accent_color: theme.err }),
    ],
  })).catch(() => {})

}
