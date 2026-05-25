import { SlashCommandBuilder,
         PermissionFlagsBits } from 'discord.js'
import { Command }             from '@type/command'
import { require_admin }       from '@utils'
import { handle_generate }     from '@commands/management/key/handlers/generate.handler'
import { handle_revoke }       from '@commands/management/key/handlers/revoke.handler'

// - /key command — license key management. subcommand logic lives in handlers/<name>.handler.ts.   - \\

export const command: Command = {
  data: new SlashCommandBuilder()
    .setName('key')
    .setDescription('Lua Aegis license key management')
    // - L-6 fix: see account.commands.ts — Administrator-gate at the Discord layer in case global - \\
    // - registration ever happens (GUILD_ID unset).                                                 - \\
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(sub =>
      sub
        .setName('generate')
        .setDescription('Generate a new AEGIS license key')
        .addStringOption(opt =>
          opt
            .setName('label')
            .setDescription('Human-readable label for the key')
            .setMaxLength(64)
            .setRequired(true),
        )
        .addStringOption(opt =>
          opt
            .setName('script_id')
            .setDescription('Script UUID this key belongs to')
            .setRequired(true),
        )
        .addIntegerOption(opt =>
          opt
            .setName('expires_days')
            .setDescription('Expiry in days from now (default: never)')
            .setMinValue(1)
            .setMaxValue(365)
            .setRequired(false),
        )
        .addIntegerOption(opt =>
          opt
            .setName('hwid_limit')
            .setDescription('Max HWID bindings (default: 3)')
            .setMinValue(1)
            .setMaxValue(10)
            .setRequired(false),
        ),
    )
    .addSubcommand(sub =>
      sub
        .setName('revoke')
        .setDescription('Revoke an AEGIS license key')
        .addStringOption(opt =>
          opt
            .setName('key')
            .setDescription('The AEGIS key to revoke (AEGIS-XXXX-XXXX-XXXX)')
            .setRequired(true),
        )
        .addStringOption(opt =>
          opt
            .setName('reason')
            .setDescription('Reason for revocation (optional)')
            .setMaxLength(256)
            .setRequired(false),
        ),
    ) as SlashCommandBuilder,

  execute: async (interaction) => {

    const sub = interaction.options.getSubcommand()

    if (!await require_admin(interaction, `/key ${sub}`)) return

    if (sub === 'generate') return handle_generate(interaction)
    if (sub === 'revoke')   return handle_revoke(interaction)

  },
}
