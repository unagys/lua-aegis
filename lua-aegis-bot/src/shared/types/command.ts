import {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  SlashCommandBuilder,
  SlashCommandOptionsOnlyBuilder,
  SlashCommandSubcommandsOnlyBuilder,
} from 'discord.js'

// - command interface - \\

export interface Command {
  data        : SlashCommandBuilder
              | SlashCommandOptionsOnlyBuilder
              | SlashCommandSubcommandsOnlyBuilder
  execute     : (interaction: ChatInputCommandInteraction) => Promise<void>
  autocomplete?: (interaction: AutocompleteInteraction) => Promise<void>
}
