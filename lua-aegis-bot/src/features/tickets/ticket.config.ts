import { theme }       from '@utils'
import { load_config } from '@bot/shared/config/loader'

// - ticket system config + shared types. deployment settings (ids, payment methods, per-type        - \\
// - options) live in src/shared/config/ticket.cfg (JSON), loaded once at startup — same pattern as    - \\
// - the reference bot. runtime state lives in state.ts, copy in ticket.messages.ts.                   - \\

export type ticket_type = 'support' | 'purchase'

export interface reason_option {
  label      : string
  value      : string
  description: string
}

export interface ticket_type_config {
  type         : ticket_type
  label        : string          // - human label: "Support" / "Purchase" - \\
  thread_prefix: string          // - thread name prefix - \\
  accent       : number          // - container accent color - \\
  show_payment : boolean         // - render the payment block inside the welcome - \\
  reasons      : reason_option[] // - panel reason options (empty for purchase) - \\
}

// - everything needed to render + manage one open ticket. cached in state.ts, rebuilt from          - \\
// - discord on restart (claimed_by + log_message_id are best-effort and may reset after a restart). - \\
export interface ticket_meta {
  type           : ticket_type
  thread_id      : string
  owner_id       : string
  open_time      : number   // - unix seconds - \\
  reason?        : string   // - support reason value (bug | trial | other) - \\
  details?       : string   // - user-provided description from the open modal - \\
  claimed_by?    : string
  log_message_id?: string   // - id of the "Ticket Opened" message in the log channel - \\
}

// - shape of ticket.cfg - \\
interface raw_ticket_type {
  name         : string
  thread_prefix: string
  accent       : string
  show_payment : boolean
  reasons      : reason_option[]
}

interface raw_ticket_cfg {
  staff_role_id        : string
  log_channel_id       : string
  closed_log_channel_id: string
  transcripts          : boolean
  payment_methods      : string[]
  ticket_types         : Record<ticket_type, raw_ticket_type>
}

const __cfg = load_config<raw_ticket_cfg>('ticket')

// - validate the boundary: both ticket types must be present - \\
if (!__cfg.ticket_types?.support || !__cfg.ticket_types?.purchase) {
  throw new Error('[ - TICKET CFG - ] ticket.cfg is missing the support/purchase ticket_types')
}

// - accent name → theme hex (defaults to info) - \\
const __accent: Record<string, number> = { ok: theme.ok, err: theme.err, info: theme.info, warn: theme.warn }

/**
 * @description deployment settings sourced from ticket.cfg (ids, transcript toggle, payment lines)
 */
export const ticket_settings = {
  staff_role_id        : __cfg.staff_role_id ?? '',
  log_channel_id       : __cfg.log_channel_id ?? '',
  closed_log_channel_id: __cfg.closed_log_channel_id ?? '',
  transcripts          : __cfg.transcripts === true,
  payment_methods      : __cfg.payment_methods ?? [],
}

// - payment methods shown inside a purchase ticket (private thread, not the public panel). edit them  - \\
// - in ticket.cfg with the real LuaAegis accounts before going live. custom emoji: <:name:id>.        - \\
export const __payment_methods: string[] = ticket_settings.payment_methods

/**
 * @description build the typed per-type config from a raw ticket.cfg entry
 * @param {ticket_type} type
 * @returns {ticket_type_config}
 */
function __build_type(type: ticket_type): ticket_type_config {

  const raw = __cfg.ticket_types[type]
  return {
    type,
    label        : raw.name,
    thread_prefix: raw.thread_prefix,
    accent       : __accent[raw.accent] ?? theme.info,
    show_payment : raw.show_payment === true,
    reasons      : raw.reasons ?? [],
  }

}

const __ticket_types: Record<ticket_type, ticket_type_config> = {
  support : __build_type('support'),
  purchase: __build_type('purchase'),
}

/**
 * @description resolve the config block for a ticket type
 * @param {ticket_type} type
 * @returns {ticket_type_config}
 */
export function get_ticket_config(type: ticket_type): ticket_type_config {

  return __ticket_types[type]

}

/**
 * @description map a support reason value to its human label (falls back to the raw value)
 * @param {ticket_type} type
 * @param {string} value
 * @returns {string}
 */
export function reason_label(type: ticket_type, value: string): string {

  const found = __ticket_types[type].reasons.find(r => r.value === value)
  return found?.label ?? value

}

/**
 * @description type guard — true when the string is a known ticket type
 * @param {string} value
 * @returns {value is ticket_type}
 */
export function is_ticket_type(value: string): value is ticket_type {

  return value === 'support' || value === 'purchase'

}
