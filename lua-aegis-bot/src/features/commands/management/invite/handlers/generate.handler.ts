import { ChatInputCommandInteraction, MessageFlags, User } from 'discord.js'
import { component, theme, edit_panel, reply_error, plan_label } from '@utils'
import { cfg }                                              from '@startup/config'
import * as aegis                                           from '@integrations/api/aegis.api'

/**
 * @description build the DM panel sent to the invited user
 * @param {string} code
 * @param {string} plan_type
 * @param {string | null} expires_at
 * @param {User} invited_by
 * @returns {component.message_payload}
 */
function build_invite_dm(code: string, plan_type: string, duration_days: number, invited_by: User): component.message_payload {

  // - invite_codes table has no per-code expiry; duration_days is how long the PLAN GRANT lasts  - \\
  // - after the code is redeemed. previous copy showed "Expired at: never" which conflated the   - \\
  // - two and confused users. clarify both with the explicit "after redemption" suffix.            - \\
  const duration_str = `${duration_days} day${duration_days === 1 ? '' : 's'} (after redemption)`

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
          `- Plan Type: \`${plan_label(plan_type)}\``,
          `- Plan Duration: \`${duration_str}\``,
          `- Invited by: <@${invited_by.id}>`,
        ]),
      ]),

      // - action container. action buttons are link-based: previously they were callback buttons     - \\
      // - (custom_id 'invite_create_account' / 'invite_extend_membership') but the admin bot has no   - \\
      // - button router, so every click 3s-timed-out into "This interaction failed". the dashboard    - \\
      // - reads ?invite=<code> on both pages and prefills the form, so a single link delivers the     - \\
      // - same UX without needing a click-handler round-trip.                                          - \\
      component.container([
        component.action_row(
          component.link_button('Create Account',    `${cfg.url_dashboard}/login?tab=signup&invite=${encodeURIComponent(code)}`),
          component.link_button('Extend Membership', `${cfg.url_dashboard}/settings/billing?invite=${encodeURIComponent(code)}`),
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
export async function handle_generate(interaction: ChatInputCommandInteraction): Promise<void> {

  // - defer ephemeral for the private confirmation reply - \\
  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const target        = interaction.options.getUser('user', true)
  const plan_type     = interaction.options.getString('plan_type', true)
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
      await dm_channel.send(build_invite_dm(result.invite_code, plan_type, result.duration_days, interaction.user))
      dm_sent = true
    } catch {
      // - dm may be closed — silently catch - \\
      dm_sent = false
    }

    // - public in-channel announcement - \\
    const ch = interaction.channel
    if (ch && ch.isTextBased() && 'send' in ch) {
      await ch.send(component.build_message({
        components: [
          component.container([
            component.text(`## <@${target.id}> has been invited to LuaAegis.\nYou were invited by <@${interaction.user.id}>. Please check your DMs for further details.`),
          ]),
        ],
      }))
    }

    await edit_panel(interaction, component.build_message({
      components: [
        component.container([
          component.text([
            '## Invite Code Generated',
            `- Code: \`${result.invite_code}\``,
            `- Plan: \`${plan_label(plan_type)}\``,
            `- Expires: in ${result.duration_days} day${result.duration_days === 1 ? '' : 's'}`,
            `- Target: <@${target.id}>`,
            `- DM sent: \`${dm_sent ? 'yes' : 'no — user may have DMs closed'}\``,
          ]),
        ], { accent_color: theme.ok }),
      ],
    }))

  } catch (err) {

    await reply_error(interaction, 'Failed to Generate Invite Code', err)

  }

}
