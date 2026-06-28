import {
  Interaction,
  ButtonInteraction,
  StringSelectMenuInteraction,
  Client,
  ModalBuilder,
  ActionRowBuilder,
  TextInputBuilder,
  TextInputStyle,
}                                                      from 'discord.js'
import { ticket_type, is_ticket_type, get_ticket_config } from '@bot/features/tickets/ticket.config'
import { open_ticket }                                 from '@bot/features/tickets/actions/open'
import { claim_ticket }                                from '@bot/features/tickets/actions/claim'
import { join_ticket }                                 from '@bot/features/tickets/actions/join'
import { add_member_prompt, add_member_select }        from '@bot/features/tickets/actions/add_member'
import { close_ticket }                                from '@bot/features/tickets/actions/close'
import { reopen_ticket }                               from '@bot/features/tickets/actions/reopen'
import { neutralize_mentions }                         from '@bot/features/tickets/_text'
import { fail }                                        from '@bot/features/tickets/_reply'

// - custom_id grammar: ticket:<action>[:<type>[:<extra>]]. actions inside a thread use the thread    - \\
// - as channelId; only the log Join button carries the thread id explicitly.                          - \\

/**
 * @description show the open-ticket modal (single paragraph description)
 * @param {ButtonInteraction | StringSelectMenuInteraction} interaction
 * @param {ticket_type} type
 * @param {string | undefined} reason
 * @returns {Promise<void>}
 */
async function show_open_modal(
  interaction: ButtonInteraction | StringSelectMenuInteraction,
  type       : ticket_type,
  reason     : string | undefined,
): Promise<void> {

  const c     = get_ticket_config(type)
  const modal = new ModalBuilder()
    .setCustomId(reason ? `ticket:modal:${type}:${reason}` : `ticket:modal:${type}`)
    .setTitle(`${c.label} Ticket`)

  const input = new TextInputBuilder()
    .setCustomId('ticket_details')
    .setLabel(type === 'purchase' ? 'What would you like to purchase?' : 'Describe your issue or request')
    .setStyle(TextInputStyle.Paragraph)
    .setMaxLength(1000)
    .setRequired(true)

  modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input))
  await interaction.showModal(modal)

}

/**
 * @description show the close-with-reason modal
 * @param {ButtonInteraction} interaction
 * @param {ticket_type} type
 * @returns {Promise<void>}
 */
async function show_close_modal(interaction: ButtonInteraction, type: ticket_type): Promise<void> {

  const modal = new ModalBuilder()
    .setCustomId(`ticket:close_modal:${type}`)
    .setTitle('Close Ticket')

  const input = new TextInputBuilder()
    .setCustomId('close_reason')
    .setLabel('Reason for closing')
    .setStyle(TextInputStyle.Paragraph)
    .setMaxLength(500)
    .setRequired(true)

  modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input))
  await interaction.showModal(modal)

}

/**
 * @description route a ticket interaction (button / select / modal) to its handler. only called for
 *   custom_ids starting with "ticket:".
 * @param {Interaction} interaction
 * @param {Client} client
 * @returns {Promise<void>}
 */
export async function handle_ticket_interaction(interaction: Interaction, client: Client): Promise<void> {

  if (!('customId' in interaction)) return
  const parts  = interaction.customId.split(':')
  const action = parts[1]
  const type   = parts[2]

  // - every ticket interaction carries a valid type in slot 2; this narrows `type` for all branches - \\
  if (!is_ticket_type(type)) return

  try {

    // - panel entrypoints - \\
    if (action === 'reason' && interaction.isStringSelectMenu()) { await show_open_modal(interaction, type, interaction.values[0]); return }
    if (action === 'open'   && interaction.isButton())           { await show_open_modal(interaction, type, undefined);            return }
    if (action === 'modal'  && interaction.isModalSubmit())      { await open_ticket(interaction, type, parts[3], client);         return }

    // - in-ticket controls - \\
    if (action === 'claim'        && interaction.isButton())         { await claim_ticket(interaction, type, client);              return }
    if (action === 'close'        && interaction.isButton())         { await close_ticket(interaction, type, undefined, client);   return }
    if (action === 'close_reason' && interaction.isButton())         { await show_close_modal(interaction, type);                  return }
    if (action === 'add'          && interaction.isButton())         { await add_member_prompt(interaction, type, client);         return }
    if (action === 'add_select'   && interaction.isUserSelectMenu()) { await add_member_select(interaction, type, client);         return }
    if (action === 'join'         && interaction.isButton())         { await join_ticket(interaction, type, parts[3], client);     return }
    if (action === 'reopen'       && interaction.isButton())         { await reopen_ticket(interaction, type, client);             return }

    if (action === 'close_modal'  && interaction.isModalSubmit()) {
      const raw    = interaction.fields.getTextInputValue('close_reason')?.trim()
      const reason = raw ? neutralize_mentions(raw) : undefined
      await close_ticket(interaction, type, reason, client)
      return
    }

  } catch (err) {
    if (interaction.isRepliable()) await fail(interaction, client, 'Ticket Action Failed', err)
  }

}
