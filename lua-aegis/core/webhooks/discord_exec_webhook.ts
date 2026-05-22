// - discord execution webhook — component v2 payload, fire-and-forget only - \\

import * as rate_limit          from '@core/security/rateLimit'
import { fingerprint_row }      from './_fingerprint_emoji'

// - SSRF protection: only allow Discord's official webhook hosts over HTTPS - \\
// - blocks user-supplied internal IPs, metadata endpoints, and arbitrary external URLs - \\
const __allowed_hosts: ReadonlySet<string> = new Set([
  'discord.com',
  'discordapp.com',
  'canary.discord.com',
  'ptb.discord.com',
])

// - M-2 fix: per-webhook-URL outbound rate limit. without this, 1k concurrent execs all fire 1k       - \\
// - HTTP POSTs to the same Discord URL at once → Discord 429s our IP (CF ban risk), and our request   - \\
// - handler stacks open sockets waiting on Discord's response. cap 100 fires/min/webhook keeps a       - \\
// - busy project visible without becoming a DoS amplifier.                                              - \\
const __WH_BUCKET_MAX     = 100
const __WH_BUCKET_WINDOW  = 60_000

/**
 * @description derive a stable bucket key for rate-limiting outbound webhook fires. uses the Discord
 *   webhook numeric id (immutable, the URL's first path segment after /api/webhooks/). the token half
 *   stays out of logs/metrics. unmatched URLs (shouldn't happen post-SSRF-guard) fall back to a hash of
 *   the URL prefix so the rate limit still applies.
 * @param {string} url
 * @returns {string}
 */
export function __wh_bucket_key(url: string): string {

  const __m = url.match(/\/api\/webhooks\/(\d{10,25})\//)
  return __m ? __m[1] : url.slice(0, 40)

}

/**
 * @description validate a webhook URL is a real Discord webhook endpoint.
 *   prevents SSRF — must be HTTPS, host must be in the Discord allowlist,
 *   pathname must match /api/webhooks/<id>/<token> shape.
 * @param {string} url
 * @returns {boolean}
 */
export function is_valid_discord_webhook(url: string): boolean {
  let parsed: URL
  try { parsed = new URL(url) } catch { return false }
  if (parsed.protocol !== 'https:') return false
  if (!__allowed_hosts.has(parsed.hostname.toLowerCase())) return false
  // - shape: /api/webhooks/<numeric_id>/<token> - \\
  return /^\/api\/webhooks\/\d{10,25}\/[\w-]{40,200}\/?$/.test(parsed.pathname)
}

// - shared helper: append ?with_components=true to a webhook URL (component v2 requires it) - \\
function __with_components(url: string): string {
  return url.includes('?') ? `${url}&with_components=true` : `${url}?with_components=true`
}

// - DO NOT REMOVE `redirect: 'manual'` from the fetch calls below. it is the load-bearing defense - \\
// - against Discord-side open redirects: any historical Discord/CDN open-redirect chained off our  - \\
// - allowlisted host could otherwise reach internal targets (SSRF). the host allowlist + manual    - \\
// - redirect mode together close that vector. if you find yourself wanting to follow redirects     - \\
// - here, instead validate that response's `Location` header still points inside the allowlist.    - \\
// - this comment is the "lint" reminder; an automated test-time check would be even better.        - \\

/**
 * @description send FFA execution notification to a Discord webhook
 * @param {string} url - discord webhook url from project settings
 * @param {{ hwid, executor, script_name, script_id, session_id, job_id }} data
 * @returns {Promise<void>}
 */
export async function send_ffa_exec_webhook(
  url        : string,
  data       : {
    hwid       : string
    executor   : string | null
    script_name: string
    script_id  : string
    session_id : string
    job_id     : string | null
  },
): Promise<void> {

  // - SSRF guard: silently drop if URL fails the allowlist - \\
  if (!is_valid_discord_webhook(url)) return

  // - M-2 fix: per-webhook outbound rate limit (silent drop on overflow). - \\
  if (!rate_limit.check_rate_limit(`wh:exec:${__wh_bucket_key(url)}`, __WH_BUCKET_WINDOW, __WH_BUCKET_MAX).allowed) {
    return
  }

  const __executor = data.executor ?? 'Unknown'
  const __job_id   = data.job_id && data.job_id.length > 0 ? data.job_id : 'unknown'

  const payload = {
    flags          : 32768,
    // - SECURITY: parse:[] disables all Discord mention parsing for this message. without it,    - \\
    // - attacker-controlled fields (e.g. executor name = "@everyone evil") would interpolate into - \\
    // - content and trigger @everyone pings in the project owner's logging channel.               - \\
    allowed_mentions: { parse: [] as string[] },
    components: [
      {
        type        : 17,
        accent_color: 0xffffff,
        components  : [
          {
            type   : 10,
            content: '### FFA User Executed\nUser successfully executed the script via **FFA mode**.',
          },
          {
            type   : 14,
            spacing: 2,
          },
          {
            type   : 10,
            content: [
              '- **HWID:**',
              `|| \`${data.hwid}\` ||`,
              `- **Executor:** ${__executor}`,
              `- **Script:** ${data.script_name} (\`${data.script_id}\`)`,
              `- **Session ID:** \`${data.session_id}\``,
              `- **Job ID:** \`${__job_id}\``,
            ].join('\n'),
          },
        ],
      },
    ],
  }

  // - 5s timeout protects the fire-and-forget background task from a flaky Discord edge holding - \\
  // - the TCP connection open. without it, many concurrent stalled requests pin sockets+memory.  - \\
  await fetch(__with_components(url), {
    method  : 'POST',
    headers : { 'Content-Type': 'application/json' },
    body    : JSON.stringify(payload),
    redirect: 'manual',
    signal  : AbortSignal.timeout(5000),
  })

}

/**
 * @description send whitelisted-user execution log to a Discord webhook. fired AFTER a user with
 *   a valid script_key successfully executes — gives the owner a per-execution audit trail with
 *   identity (Discord, key), counters (total executions, registered accounts, active sessions),
 *   server-instance (Job ID + Session ID), and a 4-row fingerprint emoji block for visual
 *   correlation across executions without leaking raw values.
 * @param {string} url - discord webhook url from project settings (project.settings.exec_logs_wh)
 * @param {{ hwid, executor, discord_id, user_key, total_executions, registered_accounts, active_sessions, session_id, job_id, script_name, script_id, fingerprint_inputs }} data
 * @returns {Promise<void>}
 */
export async function send_exec_log_webhook(
  url : string,
  data: {
    hwid               : string
    executor           : string | null
    discord_id         : string | null
    user_key           : string
    total_executions   : number
    registered_accounts: number
    active_sessions    : number
    session_id         : string
    job_id             : string | null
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

  // - SSRF guard: silently drop if URL fails the allowlist - \\
  if (!is_valid_discord_webhook(url)) return

  // - M-2 fix: per-webhook outbound rate limit (silent drop on overflow). - \\
  if (!rate_limit.check_rate_limit(`wh:exec:${__wh_bucket_key(url)}`, __WH_BUCKET_WINDOW, __WH_BUCKET_MAX).allowed) {
    return
  }

  const __executor = data.executor ?? 'Unknown'
  const __discord  = data.discord_id ? `<@${data.discord_id}>` : 'Not linked'
  const __job_id   = data.job_id && data.job_id.length > 0 ? data.job_id : 'unknown'

  // - 4 deterministic emoji rows derived from per-execution identity inputs - \\
  const __fp        = data.fingerprint_inputs
  const __fp_block  = [
    `${fingerprint_row(__fp.country)} → Country`,
    `${fingerprint_row(__fp.executor)} → Executor Name`,
    `${fingerprint_row(__fp.ip)} → IP Address`,
    `${fingerprint_row(__fp.roblox_uid)} → Roblox Account ID`,
  ].join('\n')

  const payload = {
    flags          : 32768,
    // - SECURITY: see send_ffa_exec_webhook — disable mention parsing so attacker-controlled - \\
    // - field values can't @everyone the owner's channel.                                     - \\
    allowed_mentions: { parse: [] as string[] },
    components: [
      {
        type        : 17,
        accent_color: 0xffffff,
        components  : [
          {
            type   : 10,
            content: `## Execution Successful\nThis user has run the script \`${data.total_executions}\` times.`,
          },
          {
            type   : 14,
            spacing: 2,
          },
          {
            type   : 10,
            content: [
              '- **User HWID:**',
              `\`${data.hwid}\``,
              `- **Executor:** ${__executor}`,
              `- **Discord:** ${__discord}`,
              `- **Registered Accounts:** ${data.registered_accounts}`,
              `- **Active Sessions:** ${data.active_sessions}`,
            ].join('\n'),
          },
          {
            type   : 14,
            spacing: 2,
          },
          {
            type   : 10,
            content: [
              `- **Access Key:** ||${data.user_key}||`,
              `- **Job ID:** \`${__job_id}\``,
              `- **Session ID:** \`${data.session_id}\``,
              '- **Fingerprint:**',
              __fp_block,
              `- **Script:** ${data.script_name} (\`${data.script_id}\`)`,
            ].join('\n'),
          },
        ],
      },
    ],
  }

  // - 5s timeout — see send_ffa_exec_webhook for rationale. - \\
  await fetch(__with_components(url), {
    method  : 'POST',
    headers : { 'Content-Type': 'application/json' },
    body    : JSON.stringify(payload),
    redirect: 'manual',
    signal  : AbortSignal.timeout(5000),
  })

}
