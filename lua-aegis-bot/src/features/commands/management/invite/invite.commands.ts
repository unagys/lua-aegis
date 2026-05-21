import { ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder, User } from 'discord.js'
import { Command }                                                             from '@t/command'
import { component, error }                                                    from '@utils'
import { cfg }                                                                 from '@startup/config'
import * as aegis                                                              from '@integrations/api/aegis.api'

// - /invite command — invite code management - \\

// - plan type display labels - \\
const __plan_labels: Record<string, string> = {
  free      : 'Free',
  starter   : 'Starter',
  pro       : 'Pro',
  enterprise: 'Enterprise',
}

/**
 * @description build the DM embed sent to the invited user
 * @param {string} code
 * @param {string} plan_type
 * @param {string | null} expires_at
 * @param {User} invited_by
 * @returns {object}
 */
function build_invite_dm(code: string, plan_type: string, expires_at: string | null, invited_by: User): object {

  const expire_str = expires_at
    ? `<t:${Math.floor(new Date(expires_at).getTime() / 1000)}:F>`
    : 'never'

  const plan_label = __plan_labels[plan_type] ?? plan_type

  return component.build_message({
    components: [

      // - header container - \\
      component.container([
        component.text([
          '## You have been invited to LuaAegis.',
          'You can use this invite code to Create Account or Extend Membership',
        ]),
      ]),

      // - code details container - \\
      component.container([
        component.text([
          '- Click here to reveal:',
          `||\`\`\`\n${code}\n\`\`\`||`,
          `- Plan Type: \`${plan_label}\``,
          `- Expired at: ${expire_str}`,
          `- Invited by: <@${invited_by.id}>`,
        ]),
      ]),

      // - action container - \\
      component.container([
        component.action_row(
          component.success_button('Create Account',       'invite_create_account'),
          component.secondary_button('Extend Membership',  'invite_extend_membership'),
        ),
        component.divider(),
        component.action_row(
          component.link_button('FAQ',        cfg.url_faq),
          component.link_button('BOT Invite', cfg.url_bot_invite),
          component.link_button('API Docs',   cfg.url_api_docs),
        ),
      ]),

    ],
  })

}

/**
 * @description /invite generate — generate a new lua-aegis invite code and DM the target user
 * @param {ChatInputCommandInteraction} interaction
 * @returns {Promise<void>}
 */
async function handle_generate(interaction: ChatInputCommandInteraction): Promise<void> {

  // - defer ephemeral for the private confirmation reply - \\
  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const target       = interaction.options.getUser('user', true)
  const plan_type    = interaction.options.getString('plan_type', true)
  const duration_days = interaction.options.getInteger('duration_days') ?? 30

  try {

    const result = await aegis.api_invite_generate({
      plan_type,
      created_by   : interaction.user.username,
      duration_days,
    })

    // - attempt DM to target user - \\
    let dm_sent = false
    try {

      const dm_channel = await target.createDM()
      await dm_channel.send(build_invite_dm(result.invite_code, __plan_labels[plan_type] ?? plan_type, null, interaction.user) as any)
      dm_sent = true

    } catch {

      // - dm may be closed — silently catch - \\
      dm_sent = false

    }

    // - public in-channel announcement - \\
    const ch = interaction.channel
    if (ch && ch.isTextBased() && 'send' in ch) {
      await (ch as { send: (opts: unknown) => Promise<unknown> }).send({
        ...component.build_message({
          components: [
            component.container([
              component.text(`## <@${target.id}> has been invited to LuaAegis.\nYou were invited by <@${interaction.user.id}>. Please check your DMs for further details.`),
            ]),
          ],
        }),
      })
    }

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container([
            component.text([
              '## Invite Code Generated',
              `- Code: \`${result.invite_code}\``,
              `- Plan: \`${__plan_labels[plan_type] ?? plan_type}\``,
              `- Expires: in ${result.duration_days} day${result.duration_days === 1 ? '' : 's'}`,
              `- Target: <@${target.id}>`,
              `- DM sent: \`${dm_sent ? 'yes' : 'no — user may have DMs closed'}\``,
            ]),
          ], { accent_color: 0x57F287 }),
        ],
      }) as any,
    })

  } catch (err) {

    const msg = error.extract_err_msg(err)
    error.debug_err('INVITE GENERATE', err)
    console.log(`[ - INVITE GENERATE - ] error: ${msg}`)

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container([
            component.text([
              '## Failed to Generate Invite Code',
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
    .setName('invite')
    .setDescription('Lua Aegis invite code management')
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
              { name: 'Free',       value: 'free'       },
              { name: 'Starter',    value: 'starter'    },
              { name: 'Pro',        value: 'pro'        },
              { name: 'Enterprise', value: 'enterprise' },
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
    ) as SlashCommandBuilder,

  execute: async (interaction) => {

    const sub = interaction.options.getSubcommand()
    if (sub === 'generate') return handle_generate(interaction)

  },
}
