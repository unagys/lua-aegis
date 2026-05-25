import { ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from 'discord.js'
import { Command }                                                          from '@type/command'
import { component, error }                                                 from '@utils'
import { has_administrator }                                                 from '@utils/permissions'
import * as guild_config                                                    from '@managers/guild_config.manager'

// - /logout — clears the guild's bot_guild_configs row + in-process api_key cache. - \\

export const command: Command = {

  data: new SlashCommandBuilder()
    .setName('logout')
    .setDescription('Disconnect this server from your Lua Aegis account')
    .setDMPermission(false),

  execute: async (interaction: ChatInputCommandInteraction): Promise<void> => {

    if (!interaction.guildId) return
    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    if (!has_administrator(interaction)) {
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.danger,
              components  : [component.text('You need the **Administrator** permission to run /logout.')],
            }),
          ],
        }),
      })
      return
    }

    try {
      await guild_config.delete_guild_config(interaction.guildId)
    } catch (err) {
      const msg = error.extract_err_msg(err)
      error.debug_err('LOGOUT', err)
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.danger,
              components  : [
                component.text('## Logout Failed'),
                component.divider(),
                component.text(`- Error: \`${msg}\``),
              ],
            }),
          ],
        }),
      })
      return
    }

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [
              component.text('## Logged Out'),
              component.divider(),
              component.text('This server is no longer connected to a Lua Aegis account. Re-run `/login` to reconnect. Existing panel messages remain in the channel but their buttons will fail until you log in again.'),
            ],
          }),
        ],
      }),
    })

  },

}
