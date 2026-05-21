import { ButtonInteraction, ModalSubmitInteraction, StringSelectMenuInteraction } from 'discord.js'

// - shared dispatch tables — prefix-based routing for buttons, modals, and string selects.        - \\
// - each feature folder registers its handlers by importing this module from its top-level file. - \\

export type button_handler = (interaction: ButtonInteraction) => Promise<void>
export type modal_handler  = (interaction: ModalSubmitInteraction) => Promise<void>
export type select_handler = (interaction: StringSelectMenuInteraction) => Promise<void>

export const button_handlers: { prefix: string; handler: button_handler }[] = []
export const modal_handlers : { prefix: string; handler: modal_handler  }[] = []
export const select_handlers: { prefix: string; handler: select_handler }[] = []

/**
 * @description register a button handler keyed by a custom_id prefix (matched with startsWith).
 *   pass an exact custom_id to match only that exact string.
 * @param {string}          prefix
 * @param {button_handler}  handler
 * @returns {void}
 */
export function register_button(prefix: string, handler: button_handler): void {
  button_handlers.push({ prefix, handler })
}

/**
 * @description register a modal-submit handler keyed by a custom_id prefix.
 * @param {string}        prefix
 * @param {modal_handler} handler
 * @returns {void}
 */
export function register_modal(prefix: string, handler: modal_handler): void {
  modal_handlers.push({ prefix, handler })
}

/**
 * @description register a string-select handler keyed by a custom_id prefix.
 * @param {string}         prefix
 * @param {select_handler} handler
 * @returns {void}
 */
export function register_select(prefix: string, handler: select_handler): void {
  select_handlers.push({ prefix, handler })
}
