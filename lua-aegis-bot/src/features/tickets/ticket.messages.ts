import { component, theme }                                              from '@utils'
import { cfg }                                                          from '@startup/config'
import { ticket_type, ticket_meta, get_ticket_config, reason_label, ticket_settings, __payment_methods } from '@bot/features/tickets/ticket.config'

// - all ticket copy in one place. english only. every payload goes through component.build_message. - \\

/**
 * @description build the public ticket panel for a channel (support = reason select, purchase =
 *   open button + pricing link). payment account details are NOT shown here — only inside the
 *   private ticket thread.
 * @param {ticket_type} type
 * @returns {component.message_payload}
 */
export function build_panel(type: ticket_type): component.message_payload {

  const c = get_ticket_config(type)

  if (type === 'support') {
    return component.build_message({
      components: [
        component.container([
          component.text([
            '## Support Ticket',
            'Need help? Open a ticket to report a bug, claim a trial, or ask a question.',
            '',
            'Pick a reason below and tell us what you need — our staff will assist you shortly.',
          ]),
          component.divider(),
          component.action_row(
            component.string_select(
              'ticket:reason:support',
              'Select a reason',
              c.reasons.map(r => ({ label: r.label, value: r.value, description: r.description })),
            ),
          ),
        ], { accent_color: c.accent }),
      ],
    })
  }

  return component.build_message({
    components: [
      component.container([
        component.text([
          '## Purchase Ticket',
          'Open a ticket to purchase a LuaAegis plan. Please only open one if you intend to buy — empty tickets will be closed.',
          '',
          'Payment methods are shown inside your private ticket once it opens.',
        ]),
        component.divider(),
        component.action_row(
          component.primary_button('Open Ticket', 'ticket:open:purchase'),
        ),
        component.action_row(
          component.link_button('View Pricing', `${cfg.url_dashboard}/#pricing`),
        ),
      ], { accent_color: c.accent }),
    ],
  })

}

/**
 * @description build the welcome message posted (and pinned) inside a new ticket thread
 * @param {ticket_meta} meta
 * @returns {component.message_payload}
 */
export function build_welcome(meta: ticket_meta): component.message_payload {

  const c     = get_ticket_config(meta.type)
  const lines = [
    `## ${c.label} Ticket`,
    `Welcome, <@${meta.owner_id}>! A staff member will assist you shortly.`,
  ]
  if (meta.reason)  lines.push(`- Reason: \`${reason_label(meta.type, meta.reason)}\``)
  if (meta.details) lines.push(`- Details: ${meta.details}`)

  const children: component.container_child[] = [component.text(lines)]

  if (c.show_payment) {
    children.push(component.divider())
    children.push(component.text(['## Payment Methods', ...__payment_methods]))
  }

  children.push(component.divider())
  children.push(component.action_row(
    component.danger_button('Close Ticket',       `ticket:close:${meta.type}`),
    component.secondary_button('Close with Reason', `ticket:close_reason:${meta.type}`),
    component.primary_button('Claim Ticket',       `ticket:claim:${meta.type}`),
    component.secondary_button('Add Member',        `ticket:add:${meta.type}`),
  ))

  return component.build_message({
    components      : [component.container(children, { accent_color: c.accent })],
    allowed_mentions: { users: [meta.owner_id] },
  })

}

/**
 * @description build the "Ticket Opened" log message (re-rendered on claim to update the status).
 *   pings the staff role when one is configured.
 * @param {ticket_meta} meta
 * @param {string} thread_id
 * @returns {component.message_payload}
 */
export function build_log_opened(meta: ticket_meta, thread_id: string): component.message_payload {

  const c              = get_ticket_config(meta.type)
  const lines: string[] = []
  if (ticket_settings.staff_role_id) lines.push(`<@&${ticket_settings.staff_role_id}>`)
  lines.push('## Ticket Opened')
  lines.push(`- Type: \`${c.label}\``)
  lines.push(`- Opened by: <@${meta.owner_id}>`)
  if (meta.reason) lines.push(`- Reason: \`${reason_label(meta.type, meta.reason)}\``)
  lines.push(`- Channel: <#${thread_id}>`)
  lines.push(`- Claimed by: ${meta.claimed_by ? `<@${meta.claimed_by}>` : '`Not claimed`'}`)
  lines.push(`- Opened: <t:${meta.open_time}:F>`)

  return component.build_message({
    components      : [
      component.container([
        component.text(lines),
        component.divider(),
        component.action_row(
          component.primary_button('Join Ticket', `ticket:join:${meta.type}:${thread_id}`),
        ),
      ], { accent_color: c.accent }),
    ],
    allowed_mentions: ticket_settings.staff_role_id ? { roles: [ticket_settings.staff_role_id] } : { parse: [] },
  })

}

/**
 * @description build the DM sent to the owner when their ticket opens
 * @param {ticket_meta} meta
 * @param {string} thread_url
 * @returns {component.message_payload}
 */
export function build_dm_opened(meta: ticket_meta, thread_url: string): component.message_payload {

  const c = get_ticket_config(meta.type)

  return component.build_message({
    components: [
      component.container([
        component.text([
          `## ${c.label} Ticket Opened`,
          'Your ticket has been created. Use the button below to jump to it.',
          `- Opened: <t:${meta.open_time}:F>`,
        ]),
        component.action_row(
          component.link_button('View Ticket', thread_url),
        ),
      ], { accent_color: c.accent }),
    ],
  })

}

/**
 * @description build the in-thread close message (carries the Reopen button)
 * @param {ticket_type} type
 * @param {string} closed_by - user id of whoever closed it
 * @param {string} [reason]
 * @returns {component.message_payload}
 */
export function build_close_thread(type: ticket_type, closed_by: string, reason?: string): component.message_payload {

  const lines = [
    '## Ticket Closed',
    `This ticket was closed by <@${closed_by}>.`,
  ]
  if (reason) lines.push(`- Reason: ${reason}`)

  return component.build_message({
    components: [
      component.container([
        component.text(lines),
        component.divider(),
        component.action_row(
          component.secondary_button('Reopen Ticket', `ticket:reopen:${type}`),
        ),
      ], { accent_color: theme.warn }),
    ],
  })

}

/**
 * @description build the "Ticket Closed" message for the closed-log channel (transcript attached
 *   separately as a file)
 * @param {ticket_meta} meta
 * @param {string} closed_by
 * @param {string} [reason]
 * @param {boolean} [has_transcript]
 * @param {string} [transcript_file] - attachment filename to render as a V2 file component
 * @returns {component.message_payload}
 */
export function build_closed_log(
  meta            : ticket_meta,
  closed_by       : string,
  reason?         : string,
  has_transcript? : boolean,
  transcript_file?: string,
): component.message_payload {

  const c     = get_ticket_config(meta.type)
  const lines = [
    `## ${c.label} Ticket Closed`,
    `- Type: \`${c.label}\``,
    `- Opened by: ${meta.owner_id ? `<@${meta.owner_id}>` : '`unknown`'}`,
    `- Closed by: <@${closed_by}>`,
  ]
  if (meta.reason) lines.push(`- Reason: \`${reason_label(meta.type, meta.reason)}\``)
  lines.push(`- Claimed by: ${meta.claimed_by ? `<@${meta.claimed_by}>` : '`Not claimed`'}`)
  lines.push(`- Close reason: ${reason ?? '`-`'}`)
  lines.push(`- Opened: <t:${meta.open_time}:F>`)
  if (has_transcript === false) lines.push('- Transcript: `unavailable (enable TICKET_TRANSCRIPTS)`')

  return component.build_message({
    components: [
      component.container([
        component.text(lines),
        // - V2 renders only declared components, so the attachment needs an explicit file ref - \\
        ...(transcript_file ? [component.file(transcript_file)] : []),
      ], { accent_color: theme.err }),
    ],
  })

}

/**
 * @description build the DM sent to the owner when their ticket closes
 * @param {ticket_meta} meta
 * @param {string} closed_by
 * @param {string} [reason]
 * @param {string} [transcript_file] - attachment filename to render as a V2 file component
 * @returns {component.message_payload}
 */
export function build_dm_closed(meta: ticket_meta, closed_by: string, reason?: string, transcript_file?: string): component.message_payload {

  const c     = get_ticket_config(meta.type)
  const lines = [
    `## ${c.label} Ticket Closed`,
    'Your ticket has been closed.',
    `- Closed by: <@${closed_by}>`,
  ]
  if (reason) lines.push(`- Reason: ${reason}`)
  lines.push('Thank you for using LuaAegis.')

  return component.build_message({
    components: [
      component.container([
        component.text(lines),
        ...(transcript_file ? [component.file(transcript_file)] : []),
      ], { accent_color: theme.warn }),
    ],
  })

}

/**
 * @description build a simple in-thread notice (claim / join / add / reopen announcements)
 * @param {string} text
 * @param {number} [accent]
 * @returns {component.message_payload}
 */
export function build_notice(text: string, accent?: number): component.message_payload {

  return component.build_message({
    components: [
      component.container([component.text(text)], { accent_color: accent ?? theme.info }),
    ],
  })

}
