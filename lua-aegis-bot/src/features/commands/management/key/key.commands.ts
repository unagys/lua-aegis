import { ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from 'discord.js'
import { Command }                                                        from '@t/command'
import { component, error }                                               from '@utils'
import * as aegis                                                         from '@integrations/api/aegis.api'

// - /key command — license key management - \\

/**
 * @description /key generate — generate a new AEGIS license key
 * @param {ChatInputCommandInteraction} interaction
 * @returns {Promise<void>}
 */
async function handle_generate(interaction: ChatInputCommandInteraction): Promise<void> {

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const label        = interaction.options.getString('label',     true)
  const script_id    = interaction.options.getString('script_id', true)
  const expires_days = interaction.options.getInteger('expires_days') ?? undefined
  const hwid_limit   = interaction.options.getInteger('hwid_limit')   ?? undefined

  try {

    const result = await aegis.api_key_generate({ label, script_id, expires_days, hwid_limit })

    const expire_str = result.expires_at
      ? `<t:${Math.floor(new Date(result.expires_at).getTime() / 1000)}:R>`
      : 'never'

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container([
            component.text('## License Key Generated'),
            component.divider(),
            component.text([
              `- Key: \`${result.key}\``,
              `- Label: \`${result.label}\``,
              `- HWID limit: \`${result.hwid_limit}\``,
              `- Expires: ${expire_str}`,
            ]),
          ], { accent_color: 0x57F287 }),
        ],
      }) as any,
    })

  } catch (err) {

    const msg = error.extract_err_msg(err)
    error.debug_err('KEY GENERATE', err)
    console.log(`[ - KEY GENERATE - ] error: ${msg}`)

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container([
            component.text([
              '## Failed to Generate Key',
              `- Error: \`${msg}\``,
            ]),
          ], { accent_color: 0xED4245 }),
        ],
      }) as any,
    })

  }

}

/**
 * @description /key revoke — revoke an AEGIS license key
 * @param {ChatInputCommandInteraction} interaction
 * @returns {Promise<void>}
 */
async function handle_revoke(interaction: ChatInputCommandInteraction): Promise<void> {

  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const key    = interaction.options.getString('key',    true)
  const reason = interaction.options.getString('reason') ?? undefined

  try {

    await aegis.api_key_revoke({ key, reason })

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container([
            component.text([
              '## Key Revoked',
              `- Key: \`${key}\``,
              ...(reason ? [`- Reason: ${reason}`] : []),
            ]),
          ], { accent_color: 0xED4245 }),
        ],
      }) as any,
    })

  } catch (err) {

    const msg = error.extract_err_msg(err)
    error.debug_err('KEY REVOKE', err)
    console.log(`[ - KEY REVOKE - ] error: ${msg}`)

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container([
            component.text([
              '## Failed to Revoke Key',
              `- Error: \`${msg}\``,
            ]),
          ], { accent_color: 0xED4245 }),
        ],
      }) as any,
    })

  }

}

export const command: Command = {
  data: new SlashCommandBuilder()
    .setName('key')
    .setDescription('Lua Aegis license key management')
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

    if (sub === 'generate') return handle_generate(interaction)
    if (sub === 'revoke')   return handle_revoke(interaction)

  },
}
