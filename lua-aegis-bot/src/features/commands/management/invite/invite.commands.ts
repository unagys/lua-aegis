import { SlashCommandBuilder,
         PermissionFlagsBits } from 'discord.js'
import { Command }             from '@type/command'
import { require_admin }       from '@utils'
import { handle_generate }     from '@commands/management/invite/handlers/generate.handler'
import { handle_bulk }         from '@commands/management/invite/handlers/bulk.handler'

// - /invite command — invite code management. subcommand logic lives in handlers/<name>.handler.ts. - \\

export const command: Command = {
  data: new SlashCommandBuilder()
    .setName('invite')
    .setDescription('Lua Aegis invite code management')
    // - L-6 fix: see account.commands.ts — Administrator-gate at the Discord layer in case global - \\
    // - registration ever happens (GUILD_ID unset).                                                 - \\
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(sub =>
      sub
        .setName('generate')
        .setDescription('Generate and DM an invite code to a user')
        .addUserOption(opt =>
          opt
            .setName('user')
            .setDescription('Discord user to send the invite to')
            .setRequired(true),
        )
        .addStringOption(opt =>
          opt
            .setName('plan_type')
            .setDescription('Account plan type for this invite')
            .setRequired(true)
            .addChoices(
              { name: 'Starter', value: 'starter'  },
              { name: 'Pro',     value: 'pro'      },
              { name: 'Pro+',    value: 'pro_plus' },
              { name: 'Max',     value: 'max'      },
            ),
        )
        .addIntegerOption(opt =>
          opt
            .setName('duration_days')
            .setDescription('How many days the plan grant lasts (default: 30)')
            .setRequired(false)
            .setMinValue(1)
            .setMaxValue(3650),
        ),
    )
    .addSubcommand(sub =>
      sub
        .setName('bulk')
        .setDescription('Bulk-generate reseller invite codes and DM them as a .txt')
        .addStringOption(opt =>
          opt
            .setName('name')
            .setDescription('Label for this batch (e.g. reseller name) — tags every code')
            .setRequired(true)
            .setMaxLength(64),
        )
        .addStringOption(opt =>
          opt
            .setName('plan_type')
            .setDescription('Account plan type for these invites')
            .setRequired(true)
            .addChoices(
              { name: 'Starter', value: 'starter'  },
              { name: 'Pro',     value: 'pro'      },
              { name: 'Pro+',    value: 'pro_plus' },
              { name: 'Max',     value: 'max'      },
            ),
        )
        .addIntegerOption(opt =>
          opt
            .setName('amount')
            .setDescription('How many codes to generate (max 100)')
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(100),
        )
        .addIntegerOption(opt =>
          opt
            .setName('duration_days')
            .setDescription('How many days each plan grant lasts (default: 30)')
            .setRequired(false)
            .setMinValue(1)
            .setMaxValue(3650),
        ),
    ) as SlashCommandBuilder,

  execute: async (interaction) => {

    const sub = interaction.options.getSubcommand()

    if (!await require_admin(interaction, `/invite ${sub}`)) return

    if (sub === 'generate') return handle_generate(interaction)
    if (sub === 'bulk')     return handle_bulk(interaction)

  },
}
