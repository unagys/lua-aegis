import { ChatInputCommandInteraction, MessageFlags } from 'discord.js'
import { component, theme, edit_panel, reply_error }  from '@utils'
import * as aegis                                     from '@integrations/api/aegis.api'
import { plan_label, expiry_str }                     from '@commands/management/account/_shared'

/**
 * @description /account info — show a customer's plan, status, and account details
 * @param {ChatInputCommandInteraction} interaction
 * @returns {Promise<void>}
 */
export async function handle_info(interaction: ChatInputCommandInteraction): Promise<void> {

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const target = interaction.options.getUser('user', true)

  try {

    const acct      = await aegis.api_account_get(target.id)
    const is_banned = acct.status === 'banned'

    const lines = [
      `## Account — <@${target.id}>`,
      `- Username: \`${acct.username}\``,
      `- Plan: \`${plan_label(acct.plan)}\``,
      `- Status: \`${is_banned ? 'banned' : 'active'}\``,
      `- Expires: ${expiry_str(acct.expiry_date_unix)}`,
      `- Region: \`${acct.server_region || 'unknown'}\``,
      `- Registered: <t:${acct.reg_date_unix}:D>`,
    ]
    if (is_banned) {
      lines.push(`- Ban reason: \`${acct.ban_reason || 'none given'}\``)
      if (acct.banned_at) lines.push(`- Banned: <t:${acct.banned_at}:R>`)
    }

    await edit_panel(interaction, component.build_message({
      components: [
        component.container([component.text(lines)], { accent_color: is_banned ? theme.warn : theme.info }),
      ],
    }))

  } catch (err) {

    await reply_error(interaction, 'Failed to Fetch Account', err)

  }

}
