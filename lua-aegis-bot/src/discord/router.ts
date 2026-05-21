import { Client, Collection, Interaction, MessageFlags } from 'discord.js'
import { Command }                                       from '@t/command'
import { component }                                     from '@utils'

// - interaction router, all commands dispatched from here - \\

type extended_client = Client & {
  commands: Collection<string, Command>
}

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

  if (!interaction.isChatInputCommand()) return

  const command = client.commands.get(interaction.commandName)
  if (!command) return

  try {
    await command.execute(interaction)
  } catch (err) {
    console.log(`[ - ROUTER - ] error in /${interaction.commandName}: ${(err as Error).message}`)
    const err_msg = component.build_message({
      components: [
        component.container([
          component.text('An error occurred while running this command.'),
        ], { accent_color: 0xED4245 }),
      ],
    }) as any
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ ...err_msg, flags: MessageFlags.Ephemeral }).catch(() => {})
    } else {
      await interaction.reply({ ...err_msg, flags: MessageFlags.Ephemeral }).catch(() => {})
    }
  }

}
