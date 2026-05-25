import { ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from 'discord.js'
import { Command }                                                          from '@type/command'
import { component, error }                                                 from '@utils'
import { has_administrator }                                                from '@utils/permissions'
import * as guild_config                                                    from '@managers/guild_config.manager'
import * as aegis                                                           from '@integrations/api/lua_aegis.api'

// - /login api_key — bind a Lua Aegis api_key to this Discord guild. requires ManageGuild. - \\
// - validates the key by calling /me/account. stores sha256(api_key) in DB + plaintext in process cache. - \\

export const command: Command = {

  data: new SlashCommandBuilder()
    .setName('login')
    .setDescription('Log this server in to Lua Aegis with your account API key')
    .setDMPermission(false)
    .addStringOption(opt =>
      opt
        .setName('api_key')
        .setDescription('Your Login Key from Settings → Profile (NOT the API Token from Settings → API Tokens)')
        .setRequired(true)
        .setMinLength(8)
        .setMaxLength(128),
    ),

  execute: async (interaction: ChatInputCommandInteraction): Promise<void> => {

    if (!interaction.guildId) return
    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    if (!has_administrator(interaction)) {
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.danger,
              components  : [component.text('You need the **Administrator** permission to run /login.')],
            }),
          ],
        }),
      })
      return
    }

    const api_key = interaction.options.getString('api_key', true).trim()

    // - credential-type guard: 64-hex strings are developer_api_tokens (Bearer-only, can't be used   - \\
    // - for /login). reply with a clear pointer instead of letting the API reject with a generic     - \\
    // - "Invalid credentials" the user will misread as a typo. login_key is always 32 hex.            - \\
    if (/^[0-9a-f]{64}$/i.test(api_key)) {
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.warning,
              components  : [
                component.text('## Wrong Credential Type'),
                component.divider(),
                component.text('That looks like an **API token** from Settings → API Tokens.'),
                component.text('For `/login`, use your **Login Key** from Settings → Profile (32-char string). API tokens only work for direct HTTP calls to `api.luaegis.net`.'),
              ],
            }),
          ],
        }),
      })
      return
    }

    let account
    try {
      const res = await aegis.me_account(api_key)
      account   = res.account
    } catch (err) {
      const msg = error.extract_err_msg(err)
      error.debug_err('LOGIN', err)
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.danger,
              components  : [
                component.text('## Login Failed'),
                component.divider(),
                component.text(`- Error: \`${msg}\``),
                component.text('Make sure the Login Key is correct. You can copy it from the dashboard at Settings → Profile → Login Key.'),
              ],
            }),
          ],
        }),
      })
      return
    }

    try {
      await guild_config.upsert_guild_config(interaction.guildId, {
        account_id : account.id,
        api_key    : api_key,
      })
    } catch (err) {
      const msg = error.extract_err_msg(err)
      error.debug_err('LOGIN_PERSIST', err)
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.danger,
              components  : [
                component.text('## Login Failed'),
                component.divider(),
                component.text(`Could not save guild config: \`${msg}\``),
              ],
            }),
          ],
        }),
      })
      return
    }

    const avatar_url  = interaction.user.displayAvatarURL()
    const expire_unix = account.api_key_expire ?? null
    const now_unix    = Math.floor(Date.now() / 1000)
    const expire_text = expire_unix === null
      ? '**No expiry**'
      : expire_unix < now_unix
        ? '**API has expired**'
        : `**<t:${expire_unix}:f>** ( <t:${expire_unix}:R> )`

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.success,
            components  : [component.text('## Logged in!')],
          }),
          component.container({
            components: [
              component.section({
                content  : [
                  '### Account info:',
                  `- Username: **${account.username}** ( Registered by <@${interaction.user.id}> )`,
                  `- Plan: **${account.plan}**`,
                  `- Joined at: <t:${account.reg_date_unix}:D>`,
                  `- Expire: ${expire_text}`,
                ],
                accessory: component.thumbnail(avatar_url),
              }),
              component.divider(2),
              component.section({
                content  : '-# <:Group16:1500837574045077585> LuaAegis - Your #1 Lua Whitelister.',
                accessory: component.secondary_button('Help', 'p_298434772290506755'),
              }),
            ],
          }),
        ],
      }),
    })

  },

}
