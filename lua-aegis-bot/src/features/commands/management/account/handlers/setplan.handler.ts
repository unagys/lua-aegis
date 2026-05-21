import { ChatInputCommandInteraction, MessageFlags } from 'discord.js'
import { component, theme, edit_panel, reply_error }  from '@utils'
import * as aegis                                     from '@integrations/api/aegis.api'
import { plan_label, expiry_str }                     from '@commands/management/account/_shared'

/**
 * @description /account setplan — set a customer's plan tier + duration
 * @param {ChatInputCommandInteraction} interaction
 * @returns {Promise<void>}
 */
export async function handle_setplan(interaction: ChatInputCommandInteraction): Promise<void> {

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const target        = interaction.options.getUser('user', true)
  const plan          = interaction.options.getString('plan', true)
  const duration_days = interaction.options.getInteger('duration_days') ?? undefined

  try {

    const result = await aegis.api_account_setplan({ discord_id: target.id, plan, duration_days })

    await edit_panel(interaction, component.build_message({
      components: [
        component.container([
          component.text([
            '## Plan Updated',
            `- User: <@${target.id}>`,
            `- Plan: \`${plan_label(result.plan)}\``,
            `- Expires: ${expiry_str(result.expiry_date_unix)}`,
          ]),
        ], { accent_color: theme.ok }),
      ],
    }))

  } catch (err) {

    await reply_error(interaction, 'Failed to Update Plan', err)

  }

}
