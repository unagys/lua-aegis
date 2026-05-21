import { ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from 'discord.js'
import { Command }                                          from '@t/command'
import { component }                                        from '@utils'
import * as aegis                                           from '@integrations/api/aegis.api'
import { cfg }                                             from '@startup/config'

// - /ping command — bot and API health check - \\

export const command: Command = {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Check bot latency and Lua Aegis API status'),

  /**
   * @description /ping — gateway and API latency reply
   * @param {ChatInputCommandInteraction} interaction
   * @returns {Promise<void>}
   */
  execute: async (interaction: ChatInputCommandInteraction) => {

    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    const gateway_latency = interaction.client.ws.ping

    let api_latency = -1
    let api_status  = 'offline'

    try {
      api_latency = await aegis.api_ping()
      api_status  = 'online'
    } catch {
      api_status = 'offline'
    }

    const api_latency_str = api_latency >= 0 ? `${api_latency}ms` : 'N/A'
    const status_color    = api_status === 'online' ? 0x57F287 : 0xED4245

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container([
            component.text('## Lua Aegis Bot Status'),
            component.divider(),
            component.text([
              `- Gateway latency: \`${gateway_latency}ms\``,
              `- API latency: \`${api_latency_str}\``,
              `- API status: \`${api_status}\``,
              `- API host: \`${cfg.aegis_base_url}\``,
            ]),
          ], { accent_color: status_color }),
        ],
      }) as any,
    })

  },
}
