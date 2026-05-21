// - minimal component v2 builder for lua-aegis-bot - \\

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

/**
 * @description build a text component from a string or string array
 * @param {string | string[]} lines
 * @returns {object}
 */
export function text(lines: string | string[]): object {

  const content = Array.isArray(lines) ? lines.join('\n') : lines
  return { type: __type.text, content }

}

/**
 * @description build a divider component
 * @returns {object}
 */
export function divider(): object {

  return { type: __type.divider, spacing: 2, divider: true }

}

/**
 * @description build a primary button
 * @param {string} label
 * @param {string} custom_id
 * @returns {object}
 */
export function primary_button(label: string, custom_id: string): object {

  return { type: __type.button, style: __style.primary, label, custom_id }

}

/**
 * @description build a secondary button
 * @param {string} label
 * @param {string} custom_id
 * @returns {object}
 */
export function secondary_button(label: string, custom_id: string): object {

  return { type: __type.button, style: __style.secondary, label, custom_id }

}

/**
 * @description build a danger button
 * @param {string} label
 * @param {string} custom_id
 * @returns {object}
 */
export function danger_button(label: string, custom_id: string): object {

  return { type: __type.button, style: __style.danger, label, custom_id }

}

/**
 * @description build a success (green) button
 * @param {string} label
 * @param {string} custom_id
 * @returns {object}
 */
export function success_button(label: string, custom_id: string): object {

  return { type: __type.button, style: __style.success, label, custom_id }

}

/**
 * @description build a link button (style 5 — opens URL, no custom_id)
 * @param {string} label
 * @param {string} url
 * @returns {object}
 */
export function link_button(label: string, url: string): object {

  return { type: __type.button, style: __style.link, label, url }

}

/**
 * @description build an action row containing buttons
 * @param {...object} buttons
 * @returns {object}
 */
export function action_row(...buttons: object[]): object {

  return { type: __type.action_row, components: buttons }

}

/**
 * @description build a container wrapping multiple components
 * @param {object[]} components
 * @param {{ accent_color?: number }} opts
 * @returns {object}
 */
export function container(components: object[], opts?: { accent_color?: number }): object {

  return {
    type        : __type.container,
    components,
    accent_color: opts?.accent_color ?? null,
  }

}

/**
 * @description build a top-level Component V2 message payload (flags: 32768)
 * @param {{ components: object[] }} opts
 * @returns {object}
 */
export function build_message(opts: { components: object[] }): object {

  return {
    flags     : 32768,
    components: opts.components,
  }

}
