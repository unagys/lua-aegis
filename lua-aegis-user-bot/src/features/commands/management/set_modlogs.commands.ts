import {
  ChannelType,
  ChatInputCommandInteraction,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextChannel,
}                                          from 'discord.js'
import { Command }                          from '@type/command'
import { component, error }                from '@utils'
import { has_administrator }               from '@utils/permissions'
import * as modlog                         from '@managers/modlog.manager'

// - /set_modlogs — configure the moderation log webhook for audit trail.                            - \\
// - owner picks either a channel (bot auto-creates webhook) or pastes a webhook URL directly.       - \\
// - stored in bot_guild_configs.modlog_webhook_url per guild.                                         - \\

export default {

  data: new SlashCommandBuilder()
    .setName('set_modlogs')
    .setDescription('Configure moderation log channel for audit trail')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addChannelOption(opt =>
      opt
        .setName('channel')
        .setDescription('Channel to send mod logs to (bot creates a webhook automatically)')
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(false),
    )
    .addStringOption(opt =>
      opt
        .setName('webhook')
        .setDescription('Direct webhook URL (if you prefer to provide your own)')
        .setRequired(false),
    ),

  async execute(interaction: ChatInputCommandInteraction) {

    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    const guild = interaction.guild
    if (!guild) {
      await interaction.editReply({ ...component.build_message({ components: [
        component.container({ accent_color: component.accent.danger, components: [component.text('This command can only be used in a server.')] }),
      ] }) })
      return
    }

    // - server-side gate. setDefaultMemberPermissions(Administrator) above is only a Discord UI hint - \\
    // - and guild admins can override it per-command, so the real check happens here.                 - \\
    if (!has_administrator(interaction)) {
      await interaction.editReply({ ...component.build_message({ components: [
        component.container({ accent_color: component.accent.danger, components: [
          component.text('You need the **Administrator** permission to run /set_modlogs.'),
        ] }),
      ] }) })
      return
    }

    const __channel   = interaction.options.getChannel('channel') as TextChannel | null
    const __webhook   = interaction.options.getString('webhook')

    if (!__channel && !__webhook) {
      await interaction.editReply({ ...component.build_message({ components: [
        component.container({ accent_color: component.accent.warning, components: [
          component.text('## Missing option\nProvide either a **channel** (bot creates webhook) or a **webhook URL**.'),
        ] }),
      ] }) })
      return
    }

    let __webhook_url: string

    if (__channel) {
      // - auto-create webhook on the channel - \\
      try {
        const __wh = await __channel.createWebhook({ name: 'Lua Aegis Logs', reason: '/set_modlogs command' })
        __webhook_url = __wh.url
      } catch (e) {
        await interaction.editReply({ ...component.build_message({ components: [
          component.container({ accent_color: component.accent.danger, components: [
            component.text(`## Failed to create webhook\nMake sure the bot has **Manage Webhooks** permission in ${__channel}.`),
          ] }),
        ] }) })
        return
      }
    } else {
      // - validate webhook URL format - \\
      if (!__webhook!.startsWith('https://discord.com/api/webhooks/') && !__webhook!.startsWith('https://discordapp.com/api/webhooks/')) {
        await interaction.editReply({ ...component.build_message({ components: [
          component.container({ accent_color: component.accent.danger, components: [
            component.text('## Invalid webhook URL\nMust start with `https://discord.com/api/webhooks/...`'),
          ] }),
        ] }) })
        return
      }
      __webhook_url = __webhook!
    }

    // - save to DB - \\
    try {
      await modlog.set_webhook_url(guild.id, __webhook_url)
    } catch (e) {
      await interaction.editReply({ ...component.build_message({ components: [
        component.container({ accent_color: component.accent.danger, components: [
          component.text('## Failed to save\nMake sure the bot is logged in with `/login` first.'),
        ] }),
      ] }) })
      return
    }

    // - confirm + send test message - \\
    await modlog.send(guild.id, 'user.whitelisted', {
      actor_id    : interaction.user.id,
      target_id   : interaction.user.id,
      project_name: 'Test Project',
      project_id  : 'test',
      note        : 'Modlog setup test — if you see this, it works!',
      expires_at  : Math.floor(Date.now() / 1000) + 86400 * 30,
    })

    await interaction.editReply({ ...component.build_message({ components: [
      component.container({ accent_color: component.accent.success, components: [
        component.text([
          '## Mod Logs Configured',
          __channel ? `Logging to ${__channel} via auto-created webhook.` : 'Logging via provided webhook URL.',
          '',
          'A test message was sent. Check the channel to confirm.',
        ]),
      ] }),
    ] }) })

  },

} satisfies Command
