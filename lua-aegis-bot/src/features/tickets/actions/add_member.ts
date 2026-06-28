import { ButtonInteraction, UserSelectMenuInteraction, Client, MessageFlags } from 'discord.js'
import { component, theme, is_staff }                  from '@utils'
import { ticket_type, ticket_settings }                from '@bot/features/tickets/ticket.config'
import * as msgs                                       from '@bot/features/tickets/ticket.messages'
import { get_ticket, reconstruct_meta }                from '@bot/features/tickets/state'
import { ephemeral, fail }                             from '@bot/features/tickets/_reply'

// - shared denial copy for both the prompt and the select step - \\
const __deny = 'Only the ticket owner or staff can add members.'

/**
 * @description true when the invoker may add members (the ticket owner or staff). falls back to
 *   reconstruct_meta on a cache miss so the owner still passes after a restart.
 * @param {ButtonInteraction | UserSelectMenuInteraction} interaction
 * @returns {Promise<boolean>}
 */
async function __can_add(interaction: ButtonInteraction | UserSelectMenuInteraction): Promise<boolean> {

  if (!interaction.guild) return false

  let meta = get_ticket(interaction.channelId)
  if (!meta && interaction.channel?.isThread()) meta = await reconstruct_meta(interaction.channel) ?? undefined
  if (meta?.owner_id === interaction.user.id) return true

  const member = await interaction.guild.members.fetch(interaction.user.id)
  return is_staff(member, ticket_settings.staff_role_id)

}

/**
 * @description show the user-select prompt for adding members to a ticket
 * @param {ButtonInteraction} interaction
 * @param {ticket_type} type
 * @param {Client} client
 * @returns {Promise<void>}
 */
export async function add_member_prompt(interaction: ButtonInteraction, type: ticket_type, client: Client): Promise<void> {

  try {

    // - defer first: the permission check below does a (possibly cold) member fetch - \\
    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    if (!await __can_add(interaction)) {
      await ephemeral(interaction, component.build_message({
        components: [component.container([component.text(__deny)], { accent_color: theme.err })],
      }))
      return
    }

    await ephemeral(interaction, component.build_message({
      components: [
        component.container([
          component.text('Select up to 5 members to add to this ticket.'),
          component.action_row(
            component.user_select(`ticket:add_select:${type}`, 'Select members', { min: 1, max: 5 }),
          ),
        ]),
      ],
    }))

  } catch (err) {
    await fail(interaction, client, 'Failed to Open Add-Member Menu', err)
  }

}

/**
 * @description add the selected members to the ticket thread
 * @param {UserSelectMenuInteraction} interaction
 * @param {ticket_type} _type
 * @param {Client} client
 * @returns {Promise<void>}
 */
export async function add_member_select(interaction: UserSelectMenuInteraction, _type: ticket_type, client: Client): Promise<void> {

  try {

    // - ack the component within 3s before any network work - \\
    await interaction.deferUpdate()

    if (!await __can_add(interaction)) {
      await interaction.editReply(component.build_message({
        components: [component.container([component.text(__deny)], { accent_color: theme.err })],
      }))
      return
    }

    const thread = interaction.channel
    if (!thread || !thread.isThread()) {
      await interaction.editReply(component.build_message({
        components: [component.container([component.text('This ticket no longer exists.')], { accent_color: theme.err })],
      }))
      return
    }

    const ids = interaction.values
    for (const id of ids) await thread.members.add(id).catch(() => {})

    const mentions = ids.map(id => `<@${id}>`).join(', ')
    await thread.send(msgs.build_notice(`${mentions} added to the ticket by <@${interaction.user.id}>.`, theme.ok)).catch(() => {})

    await interaction.editReply(component.build_message({
      components: [component.container([component.text(`Added ${mentions} to the ticket.`)], { accent_color: theme.ok })],
    }))

  } catch (err) {
    await fail(interaction, client, 'Failed to Add Members', err)
  }

}
