import { ChatInputCommandInteraction, MessageFlags } from 'discord.js'
import { component, theme, edit_panel, reply_error }  from '@utils'
import * as aegis                                     from '@integrations/api/aegis.api'
import { __page_size, plan_label }                    from '@commands/management/account/_shared'

/**
 * @description /account list — paginated list of customers, optionally filtered by plan
 * @param {ChatInputCommandInteraction} interaction
 * @returns {Promise<void>}
 */
export async function handle_list(interaction: ChatInputCommandInteraction): Promise<void> {

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const plan = interaction.options.getString('plan') ?? undefined
  const page = Math.max(interaction.options.getInteger('page') ?? 1, 1)

  try {

    const result = await aegis.api_accounts_list({ plan, limit: __page_size, offset: (page - 1) * __page_size })

    const header = plan
      ? `## Accounts — ${plan_label(plan)} (page ${page})`
      : `## Accounts (page ${page})`

    const rows = result.accounts.length === 0
      ? ['_No accounts on this page._']
      : result.accounts.map(a =>
          `- <@${a.discord_id}> \`${a.username}\` — \`${plan_label(a.plan)}\`${a.status === 'banned' ? ' — `banned`' : ''}`,
        )

    const footer = result.has_more ? `\n_More accounts — run with \`page:${page + 1}\`._` : ''

    await edit_panel(interaction, component.build_message({
      components: [
        component.container([component.text([header, ...rows, footer])], { accent_color: theme.info }),
      ],
    }))

  } catch (err) {

    await reply_error(interaction, 'Failed to List Accounts', err)

  }

}
