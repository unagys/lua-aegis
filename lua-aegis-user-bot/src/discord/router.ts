import { Client, Collection, Interaction } from 'discord.js'
import { Command }                          from '@type/command'
import { log_error, component }             from '@utils'
import {
  button_handlers,
  modal_handlers,
  select_handlers,
} from '@discord/registry'

// - main interaction dispatcher — routes slash commands, buttons, modals, and string selects. - \\
// - delegates to per-feature handlers registered via @discord/registry.                       - \\

interface bot_client extends Client {
  commands: Collection<string, Command>
}

/**
 * @description dispatch any incoming Discord interaction. swallows + logs handler errors.
 * @param {bot_client}  client
 * @param {Interaction} interaction
 * @returns {Promise<void>}
 */
export async function handle_interaction(

  client     : bot_client,
  interaction: Interaction,

): Promise<void> {

  // !!! SLASH COMMANDS !!! \\
  if (interaction.isChatInputCommand()) {
    const cmd = client.commands.get(interaction.commandName)
    if (!cmd) return
    try {
      await cmd.execute(interaction)
    } catch (err) {
      console.log(`[ - SLASH - ] /${interaction.commandName} error:`, err)
      await log_error(client, err as Error, `Slash:${interaction.commandName}`, {
        user : interaction.user.tag,
        guild: interaction.guild?.name ?? 'DM',
      }).catch(() => {})

      const __reply = component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [component.text('Something went wrong running this command.')],
          }),
        ],
      })

      if (interaction.deferred || interaction.replied) {
        await interaction.followUp({ ...__reply, ephemeral: true }).catch(() => {})
      } else {
        await interaction.reply({ ...__reply, ephemeral: true }).catch(() => {})
      }
    }
    return
  }

  // !!! AUTOCOMPLETE !!! \\
  if (interaction.isAutocomplete()) {
    const cmd = client.commands.get(interaction.commandName)
    if (!cmd?.autocomplete) return
    try { await cmd.autocomplete(interaction) }
    catch (err) {
      await log_error(client, err as Error, `Autocomplete:${interaction.commandName}`).catch(() => {})
    }
    return
  }

  // !!! BUTTONS !!! \\
  if (interaction.isButton()) {
    for (const { prefix, handler } of button_handlers) {
      if (interaction.customId === prefix || interaction.customId.startsWith(prefix)) {
        try { await handler(interaction); return }
        catch (err) {
          console.log(`[ - BUTTON - ] ${interaction.customId} error:`, err)
          await log_error(client, err as Error, `Button:${interaction.customId}`, {
            user : interaction.user.tag,
            guild: interaction.guild?.name ?? 'DM',
          }).catch(() => {})
          return
        }
      }
    }
    return
  }

  // !!! MODAL SUBMITS !!! \\
  if (interaction.isModalSubmit()) {
    for (const { prefix, handler } of modal_handlers) {
      if (interaction.customId === prefix || interaction.customId.startsWith(prefix)) {
        try { await handler(interaction); return }
        catch (err) {
          console.log(`[ - MODAL - ] ${interaction.customId} error:`, err)
          await log_error(client, err as Error, `Modal:${interaction.customId}`, {
            user : interaction.user.tag,
            guild: interaction.guild?.name ?? 'DM',
          }).catch(() => {})
          return
        }
      }
    }
    return
  }

  // !!! STRING SELECTS !!! \\
  if (interaction.isStringSelectMenu()) {
    for (const { prefix, handler } of select_handlers) {
      if (interaction.customId === prefix || interaction.customId.startsWith(prefix)) {
        try { await handler(interaction); return }
        catch (err) {
          console.log(`[ - SELECT - ] ${interaction.customId} error:`, err)
          await log_error(client, err as Error, `Select:${interaction.customId}`, {
            user : interaction.user.tag,
            guild: interaction.guild?.name ?? 'DM',
          }).catch(() => {})
          return
        }
      }
    }
    return
  }

}
