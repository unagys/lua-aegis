// - minimal Component V2 builder for lua-aegis-bot. typed so reply sites need no `as any`; the      - \\
// - rendered output is byte-identical to the previous untyped version — the message style is frozen. - \\

// - component type constants - \\
const __type = {
  container  : 17,
  text       : 10,
  divider    : 14,
  action_row :  1,
  button     :  2,
  section    :  9,
}

// - button style constants - \\
const __style = {
  primary  : 1,
  secondary: 2,
  success  : 3,
  danger   : 4,
  link     : 5,
}

export interface text_component {
  type   : number
  content: string
}

export interface divider_component {
  type   : number
  spacing: number
  divider: boolean
}

export interface button_component {
  type      : number
  style     : number
  label     : string
  custom_id?: string
  url      ?: string
}

export interface action_row_component {
  type      : number
  components: button_component[]
}

export type container_child = text_component | divider_component | action_row_component

export interface container_component {
  type        : number
  components  : container_child[]
  accent_color: number | null
}

export type top_level = container_component | text_component

export interface message_payload {
  flags           : number
  components      : top_level[]
  allowed_mentions?: { parse?: ('users' | 'roles' | 'everyone')[]; users?: string[]; roles?: string[] }
}

/**
 * @description build a text component from a string or string array
 * @param {string | string[]} lines
 * @returns {text_component}
 */
export function text(lines: string | string[]): text_component {

  const content = Array.isArray(lines) ? lines.join('\n') : lines
  return { type: __type.text, content }

}

/**
 * @description build a divider component
 * @returns {divider_component}
 */
export function divider(): divider_component {

  return { type: __type.divider, spacing: 2, divider: true }

}

/**
 * @description build a primary button
 * @param {string} label
 * @param {string} custom_id
 * @returns {button_component}
 */
export function primary_button(label: string, custom_id: string): button_component {

  return { type: __type.button, style: __style.primary, label, custom_id }

}

/**
 * @description build a secondary button
 * @param {string} label
 * @param {string} custom_id
 * @returns {button_component}
 */
export function secondary_button(label: string, custom_id: string): button_component {

  return { type: __type.button, style: __style.secondary, label, custom_id }

}

/**
 * @description build a danger button
 * @param {string} label
 * @param {string} custom_id
 * @returns {button_component}
 */
export function danger_button(label: string, custom_id: string): button_component {

  return { type: __type.button, style: __style.danger, label, custom_id }

}

/**
 * @description build a success (green) button
 * @param {string} label
 * @param {string} custom_id
 * @returns {button_component}
 */
export function success_button(label: string, custom_id: string): button_component {

  return { type: __type.button, style: __style.success, label, custom_id }

}

/**
 * @description build a link button (style 5 — opens URL, no custom_id)
 * @param {string} label
 * @param {string} url
 * @returns {button_component}
 */
export function link_button(label: string, url: string): button_component {

  return { type: __type.button, style: __style.link, label, url }

}

/**
 * @description build an action row containing buttons
 * @param {...button_component} buttons
 * @returns {action_row_component}
 */
export function action_row(...buttons: button_component[]): action_row_component {

  return { type: __type.action_row, components: buttons }

}

/**
 * @description build a container wrapping multiple components
 * @param {container_child[]} components
 * @param {{ accent_color?: number }} opts
 * @returns {container_component}
 */
export function container(components: container_child[], opts?: { accent_color?: number }): container_component {

  return {
    type        : __type.container,
    components,
    accent_color: opts?.accent_color ?? null,
  }

}

/**
 * @description build a top-level Component V2 message payload (flags: 32768).
 *   L-7 fix: default allowed_mentions to `{ parse: [] }` so an owner-controlled string (e.g. a
 *   panel title or audit summary that contains "@everyone") cannot ping the channel. callers that
 *   genuinely need to mention users/roles must opt-in via the explicit param.
 * @param {{ components, allowed_mentions? }} opts
 * @returns {message_payload}
 */
export function build_message(opts: {
  components       : top_level[]
  allowed_mentions?: { parse?: ('users' | 'roles' | 'everyone')[]; users?: string[]; roles?: string[] }
}): message_payload {

  return {
    flags           : 32768,
    components      : opts.components,
    allowed_mentions: opts.allowed_mentions ?? { parse: [] },
  }

}
