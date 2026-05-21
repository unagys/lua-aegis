import {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  SlashCommandBuilder,
  SlashCommandOptionsOnlyBuilder,
  SlashCommandSubcommandsOnlyBuilder,
} from 'discord.js'

// - Command interface — every src/features/commands/.../*.commands.ts file exports `command: Command` - \\

export interface Command {
  data         : SlashCommandBuilder
                | SlashCommandOptionsOnlyBuilder
                | SlashCommandSubcommandsOnlyBuilder
  execute      : (interaction: ChatInputCommandInteraction) => Promise<void>
  autocomplete?: (interaction: AutocompleteInteraction) => Promise<void>
}
