import { Client, Collection, Interaction, MessageFlags } from 'discord.js'
import { Command }                                       from '@type/command'
import { component, theme, log_error }                   from '@utils'
import { handle_ticket_interaction }                     from '@bot/features/tickets/ticket.dispatch'

// - interaction router, all commands dispatched from here - \\

type extended_client = Client & {
  commands: Collection<string, Command>
}

// - Component V2 flag (32768) OR'd with Ephemeral so the error panel renders ephemerally. - \\
const __v2_ephemeral = 32768 | MessageFlags.Ephemeral

/**
 * @description dispatch incoming interactions to the correct command handler
 * @param {Interaction} interaction
 * @param {extended_client} client
 * @returns {Promise<void>}
 */
export async function handle_interaction(
  interaction: Interaction,
  client     : extended_client,
): Promise<void> {

  // - ticket buttons / selects / modals route to the ticket module (its own try/catch inside) - \\
  if (interaction.isButton() || interaction.isStringSelectMenu()
      || interaction.isUserSelectMenu() || interaction.isModalSubmit()) {
    if (interaction.customId.startsWith('ticket:')) await handle_ticket_interaction(interaction, client)
    return
  }

  if (!interaction.isChatInputCommand()) return

  const command = client.commands.get(interaction.commandName)
  if (!command) return

  try {
    await command.execute(interaction)
  } catch (err) {

    await log_error(client, err instanceof Error ? err : new Error(String(err)), `cmd:${interaction.commandName}`, {
      user_id : interaction.user.id,
      guild_id: interaction.guildId ?? undefined,
    })

    const payload = {
      ...component.build_message({
        components: [
          component.container([
            component.text('An error occurred while running this command.'),
          ], { accent_color: theme.err }),
        ],
      }),
      flags: __v2_ephemeral,
    }

    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(payload).catch(() => {})
    } else {
      await interaction.reply(payload).catch(() => {})
    }

  }

}
