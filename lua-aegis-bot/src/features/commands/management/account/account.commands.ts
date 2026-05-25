import { SlashCommandBuilder,
         PermissionFlagsBits }  from 'discord.js'
import { Command }              from '@type/command'
import { require_admin }        from '@utils'
import { __plan_choices }       from '@commands/management/account/_shared'
import { handle_info }          from '@commands/management/account/handlers/info.handler'
import { handle_list }          from '@commands/management/account/handlers/list.handler'
import { handle_setplan }       from '@commands/management/account/handlers/setplan.handler'
import { handle_ban }           from '@commands/management/account/handlers/ban.handler'
import { handle_unban }         from '@commands/management/account/handlers/unban.handler'

// - /account command — platform customer account + plan administration. each subcommand's logic     - \\
// -  lives in handlers/<name>.handler.ts; shared constants + helpers live in _shared.ts. this file    - \\
// -  only defines the slash schema and dispatches.                                                     - \\

export const command: Command = {
  data: new SlashCommandBuilder()
    .setName('account')
    .setDescription('Manage customer accounts and plans')
    // - L-6 fix: defaultMemberPermissions=Administrator gates the command at the Discord UI/permission - \\
    // - layer regardless of guild_id. previously only cfg.guild_id (a registration gate) limited reach; - \\
    // - if GUILD_ID env was ever unset the command auto-registers globally and any user can invoke.    - \\
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(sub =>
      sub
        .setName('info')
        .setDescription('Show a customer\'s plan and account details')
        .addUserOption(opt => opt.setName('user').setDescription('Discord user to look up').setRequired(true)),
    )
    .addSubcommand(sub =>
      sub
        .setName('list')
        .setDescription('Browse customer accounts')
        .addStringOption(opt => opt.setName('plan').setDescription('Filter by plan tier').setRequired(false).addChoices(...__plan_choices))
        .addIntegerOption(opt => opt.setName('page').setDescription('Page number (default 1)').setRequired(false).setMinValue(1)),
    )
    .addSubcommand(sub =>
      sub
        .setName('setplan')
        .setDescription('Set a customer\'s plan tier and duration')
        .addUserOption(opt => opt.setName('user').setDescription('Discord user').setRequired(true))
        .addStringOption(opt => opt.setName('plan').setDescription('Plan tier to grant').setRequired(true).addChoices(...__plan_choices))
        .addIntegerOption(opt => opt.setName('duration_days').setDescription('Days the plan lasts (paid plans, default 30)').setRequired(false).setMinValue(1).setMaxValue(3650)),
    )
    .addSubcommand(sub =>
      sub
        .setName('ban')
        .setDescription('Suspend a customer account')
        .addUserOption(opt => opt.setName('user').setDescription('Discord user to suspend').setRequired(true))
        .addStringOption(opt => opt.setName('reason').setDescription('Reason for the suspension').setRequired(false).setMaxLength(256)),
    )
    .addSubcommand(sub =>
      sub
        .setName('unban')
        .setDescription('Lift a customer account suspension')
        .addUserOption(opt => opt.setName('user').setDescription('Discord user to restore').setRequired(true)),
    ) as SlashCommandBuilder,

  execute: async (interaction) => {

    const sub = interaction.options.getSubcommand()

    if (!await require_admin(interaction, `/account ${sub}`)) return

    if (sub === 'info')    return handle_info(interaction)
    if (sub === 'list')    return handle_list(interaction)
    if (sub === 'setplan') return handle_setplan(interaction)
    if (sub === 'ban')     return handle_ban(interaction)
    if (sub === 'unban')   return handle_unban(interaction)

  },
}
