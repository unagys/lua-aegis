import {
  AttachmentBuilder,
  ChatInputCommandInteraction,
  MessageFlags,
  RepliableInteraction,
  SlashCommandBuilder,
}                                                            from 'discord.js'
import { Command }                                            from '@type/command'
import { component, error, rate_limit }                       from '@utils'
import { resolve_project_or_pick }                            from '@utils/permissions'
import { render_project_picker }                              from '@utils/project_picker_render'
import { stash_pending }                                      from '@utils/project_pending_action'
import * as aegis                                             from '@integrations/api/lua_aegis.api'

// - /bulk_key amount send_to [expire_day] [key_note] [message] — generate a batch of unused keys for  - \\
// - one project and DM them as a .txt file to the recipient AND to the admin who ran it. multi-project - \\
// - guilds get the project-picker dropdown (args stashed in the pending-action cache while picking).   - \\

/**
 * @description build the recipient's DM: header + stats + optional sender message + the keys file.
 * @param {string} sender_id - admin who ran the command (shown as the sender)
 * @param {number} count
 * @param {string} expire_str - pre-formatted expiry timestamp string
 * @param {string} sent_str - pre-formatted "sent at" timestamp string
 * @param {string} file_name - attachment filename referenced by the file component
 * @param {string | undefined} message - optional sender message
 * @returns {ReturnType<typeof component.build_message>}
 */
function build_recipient_dm(
  sender_id: string,
  count    : number,
  expire_str: string,
  sent_str : string,
  file_name: string,
  message  : string | undefined,
): ReturnType<typeof component.build_message> {

  return component.build_message({
    components: [
      component.container({
        components: [
          component.text([
            `## You've Received a Key from <@${sender_id}>`,
            `<@${sender_id}> has sent you a batch of bulk keys. They are now available on your account.`,
          ]),
          component.divider(2),
          component.text([
            `- **Total keys:** ${count}`,
            `- **Keys expire in:** ${expire_str}`,
            `- **Sent:** ${sent_str}`,
          ]),
          ...(message ? [
            component.divider(2),
            component.text([`**Message from <@${sender_id}>:**`, `> ${message.replace(/\n/g, '\n> ')}`]),
          ] : []),
        ],
      }),
      component.container({ components: [component.file(file_name)] }),
    ],
  })

}

/**
 * @description core bulk-key action. shared by execute() and the project_pick dispatcher. generates the
 *   batch, DMs the recipient + admin a .txt file, and confirms via the ephemeral reply (file attached
 *   as a fallback if a DM failed).
 * @param {RepliableInteraction} interaction
 * @param {{ project_uuid: string; project_name: string; api_key: string }} ctx
 * @param {{ recipient_id: string; amount: number; expire_days?: number; key_note?: string; message?: string }} args
 * @returns {Promise<void>}
 */
export async function action_bulk_key(

  interaction: RepliableInteraction,
  ctx        : { project_uuid: string; project_name: string; api_key: string },
  args       : { recipient_id: string; amount: number; expire_days?: number; key_note?: string; message?: string },

): Promise<void> {

  try {

    const result = await aegis.bulk_generate_keys(ctx.api_key, ctx.project_uuid, {
      amount     : args.amount,
      expire_days: args.expire_days,
      key_note   : args.key_note,
    })

    const expire_str = result.key_expire
      ? `<t:${result.key_expire}:F> ( <t:${result.key_expire}:R> )`
      : '`Permanent`'
    const sent_str   = `<t:${Math.floor(Date.now() / 1000)}:F>`

    const file_name  = `bulk-keys-${result.generated}.txt`
    const buffer     = Buffer.from(result.keys.join('\n') + '\n', 'utf-8')
    const key_files  = (): AttachmentBuilder[] => [new AttachmentBuilder(buffer, { name: file_name })]

    // - DM recipient + admin copy. allowedMentions:{parse:[]} (camelCase) suppresses pings from the    -\\
    // -  optional sender message — discord.js ignores the snake_case default baked into build_message.   -\\
    let dm_recipient = false
    try {
      const u  = await interaction.client.users.fetch(args.recipient_id)
      const dm = await u.createDM()
      await dm.send({
        ...build_recipient_dm(interaction.user.id, result.generated, expire_str, sent_str, file_name, args.message),
        files          : key_files(),
        allowedMentions: { parse: [] },
      })
      dm_recipient = true
    } catch {
      dm_recipient = false
    }

    let dm_admin = false
    try {
      const dm = await interaction.user.createDM()
      await dm.send({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.success,
              components  : [
                component.text([
                  '## Bulk Keys (Your Copy)',
                  `- **Recipient:** <@${args.recipient_id}>`,
                  `- **Project:** \`${ctx.project_name}\``,
                  `- **Total keys:** ${result.generated}`,
                  `- **Keys expire in:** ${expire_str}`,
                ]),
              ],
            }),
            component.container({ components: [component.file(file_name)] }),
          ],
        }),
        files          : key_files(),
        allowedMentions: { parse: [] },
      })
      dm_admin = true
    } catch {
      dm_admin = false
    }

    // - ephemeral confirm. attach the file as a fallback when a DM failed so the keys are never lost. -\\
    const __fallback = !dm_recipient || !dm_admin
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.success,
            components  : [
              component.text([
                '## Bulk Keys Generated',
                `- **Project:** \`${ctx.project_name}\``,
                `- **Total keys:** \`${result.generated}\``,
                `- **Expires:** ${expire_str}`,
                `- **Sent to:** <@${args.recipient_id}> — DM \`${dm_recipient ? 'sent' : 'failed (DMs closed)'}\``,
                `- **Your copy:** DM \`${dm_admin ? 'sent' : 'failed (DMs closed)'}\``,
                ...(__fallback ? ['- A DM failed — the keys file is attached here as a fallback.'] : []),
              ]),
            ],
          }),
          ...(__fallback ? [component.container({ components: [component.file(file_name)] })] : []),
        ],
      }),
      files          : __fallback ? key_files() : [],
      allowedMentions: { parse: [] },
    })

  } catch (err) {
    const msg = error.extract_err_msg(err)
    error.debug_err('BULK_KEY', err)
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text('## Failed to Generate Bulk Keys'),
              component.divider(),
              component.text(`- Error: \`${msg}\``),
            ],
          }),
        ],
      }),
    })
  }

}

export const command: Command = {

  data: new SlashCommandBuilder()
    .setName('bulk_key')
    .setDescription('Generate a batch of keys and send them to a user as a file')
    .setDMPermission(false)
    .addIntegerOption(opt =>
      opt
        .setName('amount')
        .setDescription('How many keys to generate (1-1000)')
        .setMinValue(1)
        .setMaxValue(1000)
        .setRequired(true),
    )
    .addUserOption(opt =>
      opt
        .setName('send_to')
        .setDescription('User who receives the keys file in DM')
        .setRequired(true),
    )
    .addIntegerOption(opt =>
      opt
        .setName('expire_day')
        .setDescription('Days until the keys expire (omit = permanent)')
        .setMinValue(1)
        .setMaxValue(3650)
        .setRequired(false),
    )
    .addStringOption(opt =>
      opt
        .setName('key_note')
        .setDescription('Optional note saved with each key (admin-visible)')
        .setMaxLength(64)
        .setRequired(false),
    )
    .addStringOption(opt =>
      opt
        .setName('message')
        .setDescription('Optional message shown in the recipient\'s DM')
        .setMaxLength(500)
        .setRequired(false),
    ),

  execute: async (interaction: ChatInputCommandInteraction): Promise<void> => {

    // - per-user rate-limit: 3 bulk calls / 60s. bulk minting is heavy, so this is tighter than the   - \\
    // - single-key commands. the dashboard enforces the authoritative ceiling server-side.            - \\
    const __rl = rate_limit.check(`bulk_key:${interaction.user.id}`, 60_000, 3)
    if (!__rl.allowed) {
      await interaction.reply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.warning,
              components  : [
                component.text(`## Slow down\nYou've used \`/bulk_key\` too many times in a row. Try again in ${__rl.retry_after_s}s.`),
              ],
            }),
          ],
        }),
        flags: MessageFlags.Ephemeral,
      })
      return
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    const recipient   = interaction.options.getUser('send_to', true)
    const amount      = interaction.options.getInteger('amount', true)
    const expire_days = interaction.options.getInteger('expire_day') ?? undefined
    const key_note    = interaction.options.getString('key_note') ?? undefined
    const message     = interaction.options.getString('message')  ?? undefined

    const ctx = await resolve_project_or_pick(interaction)

    if (ctx.ok === 'pick') {
      const __nonce = stash_pending({
        kind         : 'bulk_key',
        user_id      : recipient.id,
        invoker_id   : interaction.user.id,
        amount,
        expire_days,
        user_note    : key_note,
        message_text : message,
        project_names: Object.fromEntries(ctx.projects.map(p => [p.uuid, p.name])),
      })
      await interaction.editReply(render_project_picker(
        { id: recipient.id, tag: recipient.tag },
        ctx.projects,
        __nonce,
        'Bulk Key',
      ))
      return
    }

    if (!ctx.ok) { await interaction.editReply(ctx.response); return }

    await action_bulk_key(interaction, ctx, {
      recipient_id: recipient.id,
      amount,
      expire_days,
      key_note,
      message,
    })

  },

}
