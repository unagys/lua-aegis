import axios from 'axios'
import { get_supabase }                from '@integrations/db/supabase'
import { container, section, text,
         build_message, thumbnail }    from '@utils/components'
import type { container_component }    from '@utils/components'

// - modlog manager — fire-and-forget webhook messages for audit events.                             - \\
// - guild owners configure a webhook via /set modlogs (channel ID or webhook URL).                  - \\
// - every action (whitelist, blacklist, redeem, etc.) calls modlog.send() after success;            - \\
// - the manager silently drops if no webhook is configured or if the POST fails.                     - \\

const __collection = 'bot_guild_configs'

// !!! ACCENT COLORS !!! \\

const __color = {
  green    : 0x2ECC71,
  red      : 0xE74C3C,
  dark_red : 0x992D22,
  blue     : 0x3498DB,
  orange   : 0xE67E22,
  yellow   : 0xF1C40F,
  teal     : 0x1ABC9C,
}

// !!! EVENT TYPES !!! \\

export type modlog_event =
  | 'user.whitelisted'
  | 'user.removed'
  | 'user.blacklisted'
  | 'user.unblacklisted'
  | 'key.redeemed'
  | 'hwid.force_reset'
  | 'session.terminated'
  | 'mass.whitelisted'
  | 'role.updated'

export interface modlog_payload {
  actor_id       ?: string
  target_id      ?: string
  target_avatar  ?: string | null
  project_name   ?: string
  project_id     ?: string
  note           ?: string | null
  reason         ?: string | null
  expires_at     ?: number | null
  action         ?: string
  key            ?: string | null
  count          ?: number
  skipped        ?: number
  resets_used    ?: string
  session_id     ?: string
  role_name      ?: string
}

// !!! WEBHOOK URL MANAGEMENT !!! \\

/**
 * @description get the modlog webhook URL for a guild, or null if not configured.
 * @param {string} guild_id
 * @returns {Promise<string | null>}
 */
export async function get_webhook_url(guild_id: string): Promise<string | null> {

  const { data, error } = await get_supabase()
    .from(__collection)
    .select('modlog_webhook_url')
    .eq('guild_id', guild_id)
    .maybeSingle()

  if (error || !data) return null
  return (data as { modlog_webhook_url: string | null }).modlog_webhook_url ?? null

}

/**
 * @description set the modlog webhook URL for a guild.
 * @param {string} guild_id
 * @param {string} webhook_url
 * @returns {Promise<void>}
 */
export async function set_webhook_url(guild_id: string, webhook_url: string): Promise<void> {

  const { error } = await get_supabase()
    .from(__collection)
    .update({ modlog_webhook_url: webhook_url })
    .eq('guild_id', guild_id)

  if (error) throw error

}

// !!! MESSAGE BUILDER !!! \\

function __build_log(event: modlog_event, p: modlog_payload): container_component[] {

  const __actor  = p.actor_id  ? `<@${p.actor_id}>` : 'System'
  const __target = p.target_id ? `<@${p.target_id}>` : 'Unknown'
  const __proj   = p.project_name ? `**${p.project_name}**` : p.project_id ?? '—'

  const __avatar_accessory = p.target_avatar
    ? { type: 11 as const, media: { url: p.target_avatar } }
    : undefined

  switch (event) {

    case 'user.whitelisted': {
      const __details = [
        `### Details`,
        `- **Project:** ${__proj}`,
        p.expires_at ? `- **Expires:** <t:${p.expires_at}:F> (<t:${p.expires_at}:R>)` : null,
        p.key ? `- **Key:** ||${p.key}||` : null,
        `- **Note:** ${p.note || '—'}`,
      ].filter(Boolean).join('\n')
      return [
        container({ accent_color: __color.green, components: [text(`## User Whitelisted\n${__actor} whitelisted ${__target}`)] }),
        container({ components: [section({ content: __details, accessory: __avatar_accessory })] }),
      ]
    }

    case 'user.removed': {
      const __details = [
        `### Details`,
        `- **Project:** ${__proj}`,
        p.key ? `- **Key:** ||${p.key}||` : null,
      ].filter(Boolean).join('\n')
      return [
        container({ accent_color: __color.red, components: [text(`## User Removed\n${__actor} removed ${__target} from whitelist`)] }),
        container({ components: [section({ content: __details, accessory: __avatar_accessory })] }),
      ]
    }

    case 'user.blacklisted': {
      const __dur = p.expires_at ? `<t:${p.expires_at}:R>` : 'Permanent'
      const __details = [
        `### Details`,
        `- **Project:** ${__proj}`,
        `- **Reason:** ${p.reason || '—'}`,
        `- **Duration:** ${__dur}`,
      ].join('\n')
      return [
        container({ accent_color: __color.dark_red, components: [text(`## User Blacklisted\n${__actor} blacklisted ${__target}`)] }),
        container({ components: [section({ content: __details, accessory: __avatar_accessory })] }),
      ]
    }

    case 'user.unblacklisted':
      return [
        container({ accent_color: __color.green, components: [text(`## User Unblacklisted\n${__actor} lifted ban on ${__target}`)] }),
        container({ components: [section({ content: `### Details\n- **Project:** ${__proj}`, accessory: __avatar_accessory })] }),
      ]

    case 'key.redeemed':
      return [
        container({ accent_color: __color.blue, components: [text(`## Key Redeemed\n${__target} redeemed a key`)] }),
        container({ components: [section({
          content: [
            `### Details`,
            `- **Project:** ${__proj}`,
            p.expires_at ? `- **Expires:** <t:${p.expires_at}:F> (<t:${p.expires_at}:R>)` : null,
            `- **Method:** Panel Button`,
          ].filter(Boolean).join('\n'),
          accessory: __avatar_accessory,
        })] }),
      ]

    case 'hwid.force_reset':
      return [
        container({ accent_color: __color.orange, components: [text(`## HWID Force Reset\n${__actor} force-reset HWID for ${__target}`)] }),
        container({ components: [section({
          content: [
            `### Details`,
            `- **Project:** ${__proj}`,
            p.resets_used ? `- **Resets used:** ${p.resets_used}` : null,
          ].filter(Boolean).join('\n'),
          accessory: __avatar_accessory,
        })] }),
      ]

    case 'session.terminated':
      return [
        container({ accent_color: __color.yellow, components: [text(`## Session Terminated\n${__actor} ${p.action ?? 'terminated'} session for ${__target}`)] }),
        container({ components: [section({
          content: [
            `### Details`,
            `- **Project:** ${__proj}`,
            `- **Action:** ${p.action ?? 'Kill'}`,
            p.session_id ? `- **Session:** \`${p.session_id}\`` : null,
          ].filter(Boolean).join('\n'),
        })] }),
      ]

    case 'mass.whitelisted':
      return [
        container({ accent_color: __color.green, components: [text(`## Mass Whitelist\n${__actor} whitelisted **${p.count ?? 0}** users`)] }),
        container({ components: [section({
          content: [
            `### Details`,
            `- **Project:** ${__proj}`,
            `- **Added:** ${p.count ?? 0}`,
            p.skipped !== undefined ? `- **Skipped:** ${p.skipped}` : null,
            p.expires_at ? `- **Expires:** <t:${p.expires_at}:F>` : null,
          ].filter(Boolean).join('\n'),
        })] }),
      ]

    case 'role.updated':
      return [
        container({ accent_color: __color.teal, components: [text(`## Role Updated\n${__target} ${p.action === 'removed' ? 'lost' : 'received'} role ${p.role_name ?? ''}`)] }),
        container({ components: [section({
          content: `### Details\n- **Project:** ${__proj}\n- **Action:** ${p.action === 'removed' ? 'Removed' : 'Added'}`,
          accessory: __avatar_accessory,
        })] }),
      ]

    default:
      return [container({ components: [text(`## Unknown Event\n${event}`)] })]

  }

}

// !!! SEND !!! \\

/**
 * @description fire-and-forget a modlog message to the guild's configured webhook.
 *   silently drops if no webhook is configured or if the POST fails. never throws.
 * @param {string} guild_id
 * @param {modlog_event} event
 * @param {modlog_payload} payload
 * @param {Buffer | null} file_attachment - optional JSON file (used by mass_whitelist)
 * @returns {Promise<void>}
 */
export async function send(
  guild_id  : string,
  event     : modlog_event,
  payload   : modlog_payload,
  file_attachment?: { name: string; content: Buffer } | null,
): Promise<void> {

  try {

    const __url = await get_webhook_url(guild_id)
    if (!__url) return

    const __components = __build_log(event, payload)
    const __msg = build_message({ components: __components })

    if (file_attachment) {
      const __form = new FormData()
      __form.append('payload_json', JSON.stringify(__msg))
      __form.append('files[0]', new Blob([file_attachment.content]), file_attachment.name)
      await axios.post(__url, __form)
    } else {
      await axios.post(__url, __msg, { headers: { 'Content-Type': 'application/json' } })
    }

  } catch {
    // - fire-and-forget — webhook failure must never break the action that triggered the log. - \\
  }

}
