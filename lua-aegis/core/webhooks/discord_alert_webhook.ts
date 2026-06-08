// - discord alert webhook — component v2 payload, fire-and-forget only. backs the project       - \\
// - settings.alert_logs_wh webhook URL with two surfaces:                                         - \\
// -   send_hwid_reset_alert_webhook  → fired by /v9/init when a reset rebinds (deferred fire)     - \\
// -   send_tamper_alert_webhook      → fired inside v9_tamper_kick for all five tamper types       - \\
// - both share the same SSRF guard + 5s timeout + manual-redirect defenses as the exec webhook.    - \\

import * as rate_limit              from '@core/security/rateLimit'
import { fingerprint_row }          from './_fingerprint_emoji'
import { is_valid_discord_webhook,
         __wh_bucket_key }          from './discord_exec_webhook'

// - M-2 fix: per-webhook outbound rate limit. alert webhooks have a separate bucket from exec        - \\
// - webhooks so a spammed exec log doesn't shadow a real tamper alert. cap 60/min — alerts fire on   - \\
// - rare events (hwid reset, tamper detection); 60/min is way above the legitimate ceiling.            - \\
const __WH_ALERT_MAX     = 60
const __WH_ALERT_WINDOW  = 60_000

// - shared helper: append ?with_components=true to a webhook URL (component v2 requires it) - \\
function __with_components(url: string): string {
  return url.includes('?') ? `${url}&with_components=true` : `${url}?with_components=true`
}

// - DO NOT REMOVE `redirect: 'manual'` from the fetch calls below — same SSRF rationale as the    - \\
// - exec webhook: a Discord-side open redirect chained off our allowlisted host could otherwise    - \\
// - reach internal targets. manual mode + host allowlist together close that vector.                - \\

/**
 * @description send "HWID Reset!" alert to a Discord webhook. fired AFTER a deferred reset rebinds
 *   at /v9/init — the owner sees BOTH the cleared HWID and the freshly-bound one in the same
 *   payload, plus a 4-row Action Fingerprint emoji block for visual key-sharing detection.
 *   (Roblox UID comes from the user's lifetime roblox_uids registry — last seen — since the current
 *   execution's UID lands at /v9/start; empty registry renders an all-blank row.)
 * @param {string} url - discord webhook url from project.settings.alert_logs_wh
 * @param {{ cleared_hwid, new_hwid, total_resets, discord_id, executor, user_key, script_name,
 *           script_id, fingerprint_inputs: { country, executor, ip, roblox_uid } }} data
 * @returns {Promise<void>}
 */
export async function send_hwid_reset_alert_webhook(
  url : string,
  data: {
    cleared_hwid       : string
    new_hwid           : string
    total_resets       : number
    discord_id         : string | null
    executor           : string | null
    user_key           : string
    script_name        : string
    script_id          : string
    fingerprint_inputs : {
      country   : string
      executor  : string
      ip        : string
      roblox_uid: string
    }
  },
): Promise<void> {

  if (!is_valid_discord_webhook(url)) return

  // - M-2 fix: per-webhook outbound rate limit (silent drop on overflow). - \\
  if (!rate_limit.check_rate_limit(`wh:alert:${__wh_bucket_key(url)}`, __WH_ALERT_WINDOW, __WH_ALERT_MAX).allowed) {
    return
  }

  const __executor = data.executor ?? 'Unknown'
  const __discord  = data.discord_id ? `<@${data.discord_id}>` : 'Not linked'

  const __fp        = data.fingerprint_inputs
  const __fp_block  = [
    `${fingerprint_row(__fp.country)} → Country`,
    `${fingerprint_row(__fp.executor)} → Executor Name`,
    `${fingerprint_row(__fp.ip)} → IP Address`,
    `${fingerprint_row(__fp.roblox_uid)} → Roblox Account ID`,
  ].join('\n')

  const payload = {
    flags          : 32768,
    allowed_mentions: { parse: [] as string[] },
    components: [
      {
        type        : 17,
        accent_color: 0xfbbf24,            // - amber, matches the warning left-bar in the spec - \\
        components  : [
          {
            type   : 10,
            content: `## HWID Reset\nThis user has reset their HWID \`${data.total_resets}\` times.\n\n! Compare the Action Fingerprint to the previous reset log. Similar colored boxes = same person; different boxes = possible key sharing.`,
          },
          {
            type   : 14,
            spacing: 2,
          },
          {
            type   : 10,
            content: [
              '- **Cleared HWID:**',
              `\`${data.cleared_hwid}\``,
              '- **New HWID:**',
              `\`${data.new_hwid}\``,
              `- **Discord:** ${__discord}`,
              `- **New Executor:** ${__executor}`,
            ].join('\n'),
          },
          {
            type   : 14,
            spacing: 2,
          },
          {
            type   : 10,
            content: [
              '- **Action Fingerprint:**',
              __fp_block,
              `- **Access Key:** ||${data.user_key}||`,
              `- **Script:** ${data.script_name} (\`${data.script_id}\`)`,
            ].join('\n'),
          },
        ],
      },
    ],
  }

  await fetch(__with_components(url), {
    method  : 'POST',
    headers : { 'Content-Type': 'application/json' },
    body    : JSON.stringify(payload),
    redirect: 'manual',
    signal  : AbortSignal.timeout(5000),
  })

}

/**
 * @description send "Suspicious activity!" tamper-detected alert to a Discord webhook. fired from
 *   inside v9_tamper_kick so all five tamper types across all four controllers (init / start /
 *   heartbeat / script_serve) emit a consistent alert with one fire site.
 * @param {string} url - discord webhook url from project.settings.alert_logs_wh
 * @param {{ type_code, tamper_label, ban_duration_s, hwid_hash, ip_hash, project_id, script_uuid,
 *           discord_id, executor, user_key, roblox_username }} data
 * @returns {Promise<void>}
 */
export async function send_tamper_alert_webhook(
  url : string,
  data: {
    type_code      : number
    tamper_label   : string
    ban_duration_s : number | null
    hwid_hash      : string | null
    ip_hash        : string
    project_id     : string
    script_uuid    : string | null
    discord_id     : string | null
    executor       : string | null
    user_key       : string | null
    roblox_username: string | null
  },
): Promise<void> {

  if (!is_valid_discord_webhook(url)) return

  // - M-2 fix: per-webhook outbound rate limit (silent drop on overflow). - \\
  if (!rate_limit.check_rate_limit(`wh:alert:${__wh_bucket_key(url)}`, __WH_ALERT_WINDOW, __WH_ALERT_MAX).allowed) {
    return
  }

  const __duration_label = data.ban_duration_s === null
    ? 'Permanent'
    : `${Math.ceil(data.ban_duration_s / 3600)} hours`
  const __executor = data.executor ?? 'Unknown'
  const __discord  = data.discord_id ? `<@${data.discord_id}>` : (data.roblox_username ? `\`${data.roblox_username}\` (Roblox)` : 'FFA — not linked')
  const __hwid     = data.hwid_hash ?? 'Unknown'
  const __script   = data.script_uuid ?? data.project_id

  // - whitelisted-only fields: only surface the key when there's a user_id behind the tamper. for - \\
  // - FFA paths the user_key is meaningless (random per-session hex).                              - \\
  const __key_line = data.user_key ? `\n- **Access Key:** ||${data.user_key}||` : ''

  const payload = {
    flags          : 32768,
    allowed_mentions: { parse: [] as string[] },
    components: [
      {
        type        : 17,
        accent_color: 0xf43f5e,            // - rose-red, signals banned/danger - \\
        components  : [
          {
            type   : 10,
            content: `## Suspicious activity!\nThis user has been banned for \`${__duration_label}\`, with the reason:\n**Tampering detected (type ${data.type_code} — ${data.tamper_label})**`,
          },
          {
            type   : 14,
            spacing: 2,
          },
          {
            type   : 10,
            content: [
              `- **Script:** \`${__script}\``,
              '- **HWID:**',
              `\`${__hwid}\``,
              `- **Executor:** ${__executor}`,
              `- **Discord:** ${__discord}${__key_line}`,
            ].join('\n'),
          },
        ],
      },
    ],
  }

  await fetch(__with_components(url), {
    method  : 'POST',
    headers : { 'Content-Type': 'application/json' },
    body    : JSON.stringify(payload),
    redirect: 'manual',
    signal  : AbortSignal.timeout(5000),
  })

}
