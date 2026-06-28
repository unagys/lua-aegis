import { SlashCommandBuilder,
         PermissionFlagsBits } from 'discord.js'
import { Command }             from '@type/command'
import { require_admin }       from '@utils'
import { handle_panel }        from '@commands/management/ticket/handlers/panel.handler'

// - /ticket-panel command — posts a Support or Purchase ticket panel into the current channel. that  - \\
// - channel becomes the parent for the private ticket threads opened from the panel.                   - \\

export const command: Command = {
  data: new SlashCommandBuilder()
    .setName('ticket-panel')
    .setDescription('Post a ticket panel in this channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(sub =>
      sub
        .setName('support')
        .setDescription('Post the Support ticket panel (bug reports, trials, questions)'),
    )
    .addSubcommand(sub =>
      sub
        .setName('purchase')
        .setDescription('Post the Purchase ticket panel'),
    ) as SlashCommandBuilder,

  execute: async (interaction) => {

    const sub = interaction.options.getSubcommand()

    if (!await require_admin(interaction, `/ticket-panel ${sub}`)) return

    if (sub === 'support')  return handle_panel(interaction, 'support')
    if (sub === 'purchase') return handle_panel(interaction, 'purchase')

  },
}
