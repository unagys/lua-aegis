import { ChatInputCommandInteraction, MessageFlags, AttachmentBuilder } from 'discord.js'
import { component, theme, edit_panel, reply_error, plan_label }        from '@utils'
import * as aegis                                                       from '@integrations/api/aegis.api'

// - filename slug for the codes attachment. keep it filesystem-safe regardless of the label typed. - \\
function build_codes_filename(name: string): string {

  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return `invite-codes-${slug || 'batch'}.txt`

}

// - one code per line, prefixed with a short human-readable header so the reseller has context. - \\
function build_codes_txt(codes: string[], name: string, plan_type: string, duration_days: number): Buffer {

  const header = [
    `# Lua Aegis invite codes`,
    `# Batch: ${name}`,
    `# Plan: ${plan_label(plan_type)}`,
    `# Duration: ${duration_days} day${duration_days === 1 ? '' : 's'} (after redemption)`,
    `# Count: ${codes.length}`,
    ``,
  ].join('\n')
  return Buffer.from(header + codes.join('\n') + '\n', 'utf-8')

}

// - shared success panel — reused for the DM-ok reply and the DM-failed inline-attachment fallback. - \\
function build_result_panel(name: string, plan_type: string, count: number, duration_days: number, dm_sent: boolean, filename: string): component.message_payload {

  return component.build_message({
    components: [
      component.container([
        component.text([
          '## Bulk Invite Codes Generated',
          `- Batch: \`${name}\``,
          `- Plan: \`${plan_label(plan_type)}\``,
          `- Duration: in ${duration_days} day${duration_days === 1 ? '' : 's'} (after redemption)`,
          `- Count: \`${count}\``,
          dm_sent
            ? '- Delivery: `sent to your DMs`'
            : '- Delivery: `DMs closed — codes attached below`',
        ]),
        // - the fallback carries the file inline, so it needs its own file component to render - \\
        ...(dm_sent ? [] : [component.file(filename)]),
      ], { accent_color: dm_sent ? theme.ok : theme.warn }),
    ],
  })

}

/**
 * @description /invite bulk — generate a batch of lua-aegis invite codes and DM them to the caller
 *   as a .txt attachment (one code per line). intended for reseller distribution.
 * @param {ChatInputCommandInteraction} interaction
 * @returns {Promise<void>}
 */
export async function handle_bulk(interaction: ChatInputCommandInteraction): Promise<void> {

  // - defer ephemeral: codes are sensitive, keep the whole flow private to the caller - \\
  await interaction.deferReply({ flags: MessageFlags.Ephemeral })

  const name          = interaction.options.getString('name', true)
  const plan_type     = interaction.options.getString('plan_type', true)
  const amount        = interaction.options.getInteger('amount', true)
  const duration_days = interaction.options.getInteger('duration_days') ?? 30

  try {

    const result = await aegis.api_invite_generate_batch({
      plan_type,
      count       : amount,
      // - created_by carries the batch label so codes are traceable to a reseller drop - \\
      created_by  : name,
      duration_days,
    })

    const filename   = build_codes_filename(name)
    const attachment = new AttachmentBuilder(
      build_codes_txt(result.invite_codes, name, plan_type, result.duration_days),
      { name: filename },
    )

    // - deliver the codes file to the caller's DMs - \\
    let dm_sent = false
    try {
      const dm_channel = await interaction.user.createDM()
      await dm_channel.send({
        ...component.build_message({
          components: [
            component.container([
              component.text([
                `## Your Lua Aegis invite codes (${result.count})`,
                `- Batch: \`${name}\``,
                `- Plan: \`${plan_label(plan_type)}\``,
                `- Duration: ${result.duration_days} day${result.duration_days === 1 ? '' : 's'} (after redemption)`,
                'Codes are attached as a .txt file — one per line. Each code redeems the plan once.',
              ]),
              component.file(filename),
            ]),
          ],
        }),
        files: [attachment],
      })
      dm_sent = true
    } catch {
      // - caller has DMs closed — fall back to attaching the file on the ephemeral reply - \\
      dm_sent = false
    }

    // - confirmation. on DM failure, re-attach the file inline so the codes are never lost - \\
    if (dm_sent) {
      await edit_panel(interaction, build_result_panel(name, plan_type, result.count, result.duration_days, true, filename))
    } else {
      await interaction.editReply({
        ...build_result_panel(name, plan_type, result.count, result.duration_days, false, filename),
        files: [attachment],
      })
    }

  } catch (err) {

    await reply_error(interaction, 'Failed to Generate Bulk Invite Codes', err)

  }

}
