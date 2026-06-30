// - Discord Component V2 builder utilities — slim port of atomic_bot/shared/utils/components.ts. - \\
// - every reply built by this bot uses build_message() so flags=32768 is auto-set.              - \\

export enum component_type {
  action_row    = 1,
  button        = 2,
  string_select = 3,
  text_input    = 4,
  user_select   = 5,
  role_select   = 6,
  channel_select= 8,
  section       = 9,
  text          = 10,
  thumbnail     = 11,
  media_gallery = 12,
  file          = 13,
  divider       = 14,
  container     = 17,
}

export enum button_style {
  primary   = 1,
  secondary = 2,
  success   = 3,
  danger    = 4,
  link      = 5,
}

export interface button_component {
  type      : number
  style     : number
  label     : string
  custom_id?: string
  url      ?: string
  emoji    ?: { id?: string; name: string }
  disabled ?: boolean
}

export interface select_option {
  label       : string
  value       : string
  description?: string
  emoji      ?: { id?: string; name: string }
  default    ?: boolean
}

export interface select_menu_component {
  type        : number
  custom_id   : string
  placeholder?: string
  options    ?: select_option[]
  min_values ?: number
  max_values ?: number
}

export interface action_row_component {
  type      : number
  components: (button_component | select_menu_component)[]
}

export interface thumbnail_component {
  type : number
  media: { url: string }
}

export interface text_component {
  type   : number
  content: string
}

export interface section_component {
  type      : number
  components: text_component[]
  accessory?: thumbnail_component | button_component
}

export interface divider_component {
  type    : number
  spacing?: number
}

export interface file_component {
  type    : number
  file    : { url: string }
  spoiler?: boolean
}

export interface container_component {
  type         : number
  components   : (section_component | text_component | divider_component | action_row_component | file_component)[]
  accent_color?: number | null
  spoiler     ?: boolean
}

export interface message_payload {
  flags          ?: number
  content        ?: string
  components      : (container_component | text_component)[]
  allowed_mentions?: { parse?: ('users' | 'roles' | 'everyone')[]; users?: string[]; roles?: string[] }
}

// !!! BUTTONS !!! \\

/**
 * @description primary-styled button (blurple).
 * @param {string} label
 * @param {string} custom_id
 * @returns {button_component}
 */
export function primary_button(label: string, custom_id: string): button_component {
  return { type: component_type.button, style: button_style.primary, label, custom_id }
}

/**
 * @description secondary-styled button (grey).
 * @param {string} label
 * @param {string} custom_id
 * @returns {button_component}
 */
export function secondary_button(label: string, custom_id: string): button_component {
  return { type: component_type.button, style: button_style.secondary, label, custom_id }
}

/**
 * @description success-styled button (green).
 * @param {string} label
 * @param {string} custom_id
 * @returns {button_component}
 */
export function success_button(label: string, custom_id: string): button_component {
  return { type: component_type.button, style: button_style.success, label, custom_id }
}

/**
 * @description danger-styled button (red).
 * @param {string} label
 * @param {string} custom_id
 * @returns {button_component}
 */
export function danger_button(label: string, custom_id: string): button_component {
  return { type: component_type.button, style: button_style.danger, label, custom_id }
}

/**
 * @description link button — non-interactive, opens URL in new tab.
 * @param {string} label
 * @param {string} url
 * @returns {button_component}
 */
export function link_button(label: string, url: string): button_component {
  return { type: component_type.button, style: button_style.link, label, url }
}

// !!! ROWS / SELECTS !!! \\

/**
 * @description wrap up to 5 buttons in a single action row.
 * @param {...button_component[]} components
 * @returns {action_row_component}
 */
export function action_row(...components: button_component[]): action_row_component {
  return { type: component_type.action_row, components }
}

/**
 * @description string select menu inside an action row.
 * @param {string}          custom_id
 * @param {string}          placeholder
 * @param {select_option[]} options
 * @returns {action_row_component}
 */
export function select_menu(
  custom_id  : string,
  placeholder: string,
  options    : select_option[],
): action_row_component {
  return {
    type      : component_type.action_row,
    components: [{ type: component_type.string_select, custom_id, placeholder, options }],
  }
}

// !!! THUMBNAIL / SECTION !!! \\

/**
 * @description thumbnail image — used as section accessory.
 * @param {string} url - image URL
 * @returns {thumbnail_component}
 */
export function thumbnail(url: string): thumbnail_component {

  return {
    type : component_type.thumbnail,
    media: { url },
  }

}

/**
 * @description section — text with an optional accessory (thumbnail or button).
 * @param {object} options
 * @param {string | string[]} options.content - section text
 * @param {thumbnail_component | button_component} options.accessory - optional side accessory
 * @returns {section_component}
 */
export function section(options: {
  content  : string | string[]
  accessory?: thumbnail_component | button_component
}): section_component {

  return {
    type      : component_type.section,
    components: [text(options.content)],
    accessory : options.accessory,
  }

}

// !!! TEXT / DIVIDER / CONTAINER !!! \\

/**
 * @description text component — accepts a single string OR an array of lines (joined with \n).
 * @param {string | string[]} content
 * @returns {text_component}
 */
export function text(content: string | string[]): text_component {
  return {
    type   : component_type.text,
    content: Array.isArray(content) ? content.join('\n') : content,
  }
}

/**
 * @description horizontal divider line. spacing 1-4 (default 1).
 * @param {number} spacing
 * @returns {divider_component}
 */
export function divider(spacing?: number): divider_component {
  const __out: divider_component = { type: component_type.divider }
  if (spacing !== undefined) __out.spacing = spacing
  return __out
}

/**
 * @description file display component (V2). references an uploaded attachment by filename — pass the
 *   matching AttachmentBuilder under `files:[]` on the send call (same name → attachment://<name>).
 * @param {string} filename - attachment filename, e.g. "keys.txt"
 * @returns {file_component}
 */
export function file(filename: string): file_component {
  return { type: component_type.file, file: { url: `attachment://${filename}` } }
}

/**
 * @description container — wraps text/divider/action_row/file, optional accent_color stripe (left edge).
 * @param {object} options
 * @returns {container_component}
 */
export function container(options: {
  components   : (section_component | text_component | divider_component | action_row_component | file_component)[]
  accent_color?: number | null
  spoiler     ?: boolean
}): container_component {
  return {
    type        : component_type.container,
    components  : options.components,
    accent_color: options.accent_color,
    spoiler     : options.spoiler,
  }
}

/**
 * @description final message payload — auto-sets flags=32768 (Component V2 marker).
 *   spread `...build_message({...})` into interaction.reply / editReply.
 *   L-7 fix: default allowed_mentions to `{ parse: [] }` so an owner-controlled string like a
 *   panel title containing "@everyone" can no longer ping the channel. callers that genuinely need
 *   to mention users/roles (mass whitelist DMs etc) override allowed_mentions explicitly.
 * @param {object} options
 * @returns {message_payload}
 */
export function build_message(options: {
  components       : (container_component | text_component)[]
  content        ?: string
  allowed_mentions?: { parse?: ('users' | 'roles' | 'everyone')[]; users?: string[]; roles?: string[] }
}): message_payload {
  return {
    flags           : 32768,
    content         : options.content,
    components      : options.components,
    allowed_mentions: options.allowed_mentions ?? { parse: [] },
  }
}

// !!! ACCENT COLOR PALETTE !!! \\

export const accent = {
  primary : 0x5865F2,    // - blurple   — neutral / info - \\
  success : 0x57F287,    // - green     — confirmations - \\
  warning : 0xFEE75C,    // - yellow    — cautions - \\
  danger  : 0xED4245,    // - red       — errors / destructive - \\
  brand   : 0x0EA5E9,    // - cyan      — bot brand color - \\
}
