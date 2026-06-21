import { ButtonInteraction, StringSelectMenuInteraction }      from 'discord.js'
import { component, error, log_error }                          from '@utils'
import {
  panel_ctx,
  not_whitelisted_reply,
  blacklisted_reply,
  hwid_cooldown_reply,
  hwid_disabled_reply,
  no_hwid_yet_reply,
  server_error_reply,
}                                                              from '@commands/panel/buttons/_panel_ctx'
import * as aegis                                              from '@integrations/api/lua_aegis.api'

// - shared panel-action layer. each buyer-self action (Get Script / Reset HWID / Get Stats) now runs  - \\
// -  against a SPECIFIC key (user_id) instead of always the canonical one, so projects with            - \\
// -  allow_multiple_keys can let a user pick which key. with_key_selection lists the user's keys and    - \\
// -  either runs the action directly (0/1 key) or renders a `pk:` select menu; the select handler then  - \\
// -  dispatches back here with the chosen user_id.                                                       - \\

type panel_interaction = ButtonInteraction | StringSelectMenuInteraction

export type panel_action_kind = 'script' | 'hwid' | 'stats'

const __action_label: Record<panel_action_kind, string> = {
  script: 'Get Script',
  hwid  : 'Reset HWID',
  stats : 'Get Stats',
}

const __SELECT_MAX = 25  // - Discord string-select hard cap on options - \\

/**
 * @description type-guard for the action segment carried in a `pk:<action>:<panel_id>` custom_id.
 * @param {string} value
 * @returns {boolean}
 */
export function is_panel_action_kind(value: string): value is panel_action_kind {

  return value === 'script' || value === 'hwid' || value === 'stats'

}

/**
 * @description confirm a candidate key (user_id) is actually one the requesting Discord user holds in
 *   this project. CRITICAL: the panel selector + Mobile Copy carry the chosen user_id in client-
 *   controlled values / custom_ids — a forged interaction could otherwise target another member's key
 *   (IDOR). we re-list the requester's own keys (by their discord_id) and check membership before any
 *   action runs against the picked user_id.
 * @param {string} api_key
 * @param {string} project_uuid
 * @param {string} discord_id - the requesting user (interaction.user.id)
 * @param {string} user_id - candidate key id from the interaction
 * @returns {Promise<boolean>}
 */
export async function key_belongs_to_user(

  api_key     : string,
  project_uuid: string,
  discord_id  : string,
  user_id     : string,

): Promise<boolean> {

  const __keys = await aegis.user_keys(api_key, project_uuid, discord_id).catch(() => [])
  return __keys.some(k => k.user_id === user_id)

}

/**
 * @description shared error→reply for panel actions: NOT_FOUND surfaces the not-whitelisted reply,
 *   anything else (5xx / network / timeout) logs + shows the generic server-error reply. keeps every
 *   action's failure handling identical so a transient outage never tells a whitelisted user to
 *   redeem again.
 * @param {panel_interaction} interaction
 * @param {panel_ctx} ctx
 * @param {unknown} err
 * @param {string} label - action label ("Get Script" | "Reset HWID" | …)
 * @param {string} log_code - log_error context tag (e.g. 'PB_SCRIPT')
 * @returns {Promise<void>}
 */
export async function reply_action_error(

  interaction: panel_interaction,
  ctx        : panel_ctx,
  err        : unknown,
  label      : string,
  log_code   : string,

): Promise<void> {

  const __code = error.extract_err_code(err)
  error.debug_err(log_code, err)
  if (__code === 'NOT_FOUND') {
    await interaction.editReply(not_whitelisted_reply(ctx.panel.id, label))
    return
  }
  await log_error(interaction.client, err as Error, log_code, {
    user : interaction.user.tag,
    guild: interaction.guild?.name ?? 'DM',
    code : __code,
  }).catch(() => {})
  await interaction.editReply(server_error_reply(label))

}

/**
 * @description format a key's created_at (ISO timestamptz) into a compact "1 Jun 20:22 2026" string
 *   for the select-option description. fixed to Asia/Jakarta (WIB) because select-option text can't
 *   use Discord's <t:> viewer-local timestamps. empty string on an unparseable date.
 * @param {string} iso
 * @returns {string}
 */
function __fmt_created(iso: string): string {

  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const __parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric',
    hour    : '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d)
  const __get = (t: string) => __parts.find(p => p.type === t)?.value ?? ''
  return `${__get('day')} ${__get('month')} ${__get('hour')}:${__get('minute')} ${__get('year')}`

}

/**
 * @description list the user's keys for the panel project, then run `kind` against the chosen one.
 *   0 keys → not-whitelisted reply · 1 key → run directly · >1 → render a `pk:` key-selector.
 * @param {panel_interaction} interaction - already deferred (reply for buttons / update for selects)
 * @param {panel_ctx} ctx
 * @param {panel_action_kind} kind
 * @returns {Promise<void>}
 */
export async function with_key_selection(

  interaction: panel_interaction,
  ctx        : panel_ctx,
  kind       : panel_action_kind,

): Promise<void> {

  const __label = __action_label[kind]

  let __keys: aegis.user_key_summary[]
  try {
    __keys = await aegis.user_keys(ctx.api_key, ctx.panel.project_uuid!, interaction.user.id)
  } catch (err) {
    await reply_action_error(interaction, ctx, err, __label, 'PB_KEYS')
    return
  }

  if (__keys.length === 0) {
    await interaction.editReply(not_whitelisted_reply(ctx.panel.id, __label))
    return
  }

  if (__keys.length === 1) {
    await dispatch_panel_action(interaction, ctx, kind, __keys[0].user_id)
    return
  }

  // - multiple keys → let the user pick which one this action targets. value carries the user_id so  -\\
  // -  the chosen key resolves unambiguously on the dashboard side.                                   -\\
  const __shown   = __keys.slice(0, __SELECT_MAX)
  const __options = __shown.map((k, i) => {
    const __when = __fmt_created(k.created_at)
    return {
      label      : `Key ${i + 1}: ${k.user_key}`.slice(0, 100),
      value      : k.user_id,
      description: (__when ? `Created at ${__when}` : 'Created at unknown').slice(0, 100),
    }
  })

  const __note = __keys.length > __SELECT_MAX
    ? `\n-# Showing the first ${__SELECT_MAX} of ${__keys.length} keys.`
    : ''

  await interaction.editReply({
    ...component.build_message({
      components: [
        component.container({
          components: [
            component.text(`## ${__label}\nYou have ${__keys.length} keys on this project — pick which one to use.${__note}`),
            component.select_menu(`pk:${kind}:${ctx.panel.id}`, 'Select a key', __options),
          ],
        }),
      ],
    }),
  })

}

/**
 * @description route a resolved (kind, identifier) to the matching perform_* action. shared by the
 *   single-key fast path and the `pk:` select handler.
 * @param {panel_interaction} interaction
 * @param {panel_ctx} ctx
 * @param {panel_action_kind} kind
 * @param {string} identifier - the chosen key's user_id
 * @returns {Promise<void>}
 */
export async function dispatch_panel_action(

  interaction: panel_interaction,
  ctx        : panel_ctx,
  kind       : panel_action_kind,
  identifier : string,

): Promise<void> {

  if (kind === 'script') return perform_get_script(interaction, ctx, identifier)
  if (kind === 'hwid')   return perform_reset_hwid(interaction, ctx, identifier)
  return perform_get_stats(interaction, ctx, identifier)

}

/**
 * @description deliver the loader script for a specific key (by user_id). mirrors the old
 *   get_script.button body but targets the chosen key and threads its user_id into the Mobile Copy
 *   button so the copy message pulls the SAME key.
 * @param {panel_interaction} interaction
 * @param {panel_ctx} ctx
 * @param {string} identifier
 * @returns {Promise<void>}
 */
export async function perform_get_script(

  interaction: panel_interaction,
  ctx        : panel_ctx,
  identifier : string,

): Promise<void> {

  let r: Awaited<ReturnType<typeof aegis.user_get>>
  try {
    r = await aegis.user_get(ctx.api_key, ctx.panel.project_uuid!, identifier)
  } catch (err) {
    await reply_action_error(interaction, ctx, err, 'Get Script', 'PB_SCRIPT')
    return
  }

  const __key = r?.user_data?.user_key
  if (typeof __key !== 'string' || __key.length === 0) {
    await interaction.editReply(not_whitelisted_reply(ctx.panel.id, 'Get Script'))
    return
  }

  if (r.user_data.status === 'banned') {
    await interaction.editReply(blacklisted_reply(ctx.panel.id, 'Get Script'))
    return
  }

  const __loader = ctx.panel.loader_script_text ?? ''
  const __body   = `script_key="${__key}";\n${__loader}`

  const __max_len = 3500
  const __snippet = __body.length > __max_len
    ? `${__body.slice(0, __max_len)}\n-- ...truncated; click Mobile Copy for the full text`
    : __body

  await interaction.editReply({
    ...component.build_message({
      components: [
        component.container({
          components: [component.text('## Loader Script\nCopy and paste this script into your executor:')],
        }),
        component.container({
          components: [
            component.text('```lua\n' + __snippet + '\n```\n-# ! Don\'t share your key or script with anyone else'),
          ],
        }),
        component.container({
          components: [
            component.action_row(
              component.secondary_button('Mobile Copy', `pb:script_mobile:${ctx.panel.id}:${r.user_data.id}`),
            ),
          ],
        }),
      ],
    }),
  })

}

/**
 * @description reset the HWID on a specific key (by user_id). mirrors the old reset_hwid.button body.
 * @param {panel_interaction} interaction
 * @param {panel_ctx} ctx
 * @param {string} identifier
 * @returns {Promise<void>}
 */
export async function perform_reset_hwid(

  interaction: panel_interaction,
  ctx        : panel_ctx,
  identifier : string,

): Promise<void> {

  try {

    const r = await aegis.reset_hwid(ctx.api_key, ctx.panel.project_uuid!, identifier)

    if (r.no_hwid_yet) {
      await interaction.editReply(no_hwid_yet_reply(ctx.panel.id))
      return
    }

    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            components: [
              component.section({
                content: [
                  '## HWID Reset Successfully!',
                  'Your HWID has been reset. You can now use the script on a new device.',
                ],
                accessory: component.secondary_button('Get Stats', `pb:stats:${ctx.panel.id}`),
              }),
            ],
          }),
        ],
      }),
    })

  } catch (err) {
    const __code = error.extract_err_code(err)
    error.debug_err('PB_HWID', err)
    if (__code === 'BANNED') {
      await interaction.editReply(blacklisted_reply(ctx.panel.id, 'Reset HWID'))
      return
    }
    if (__code === 'COOLDOWN') {
      const __msg = error.extract_err_msg(err).replace(/^\[\d+\]\s*/, '')
      await interaction.editReply(hwid_cooldown_reply(ctx.panel.id, __msg))
      return
    }
    if (__code === 'FORBIDDEN') {
      await interaction.editReply(hwid_disabled_reply(ctx.panel.id))
      return
    }
    if (__code === 'NOT_FOUND') {
      await interaction.editReply(not_whitelisted_reply(ctx.panel.id, 'Reset HWID'))
      return
    }
    await log_error(interaction.client, err as Error, 'PB_HWID', {
      user : interaction.user.tag,
      guild: interaction.guild?.name ?? 'DM',
      code : __code,
    }).catch(() => {})
    await interaction.editReply(server_error_reply('Reset HWID'))
  }

}

/**
 * @description render execution stats for a specific key (by user_id). mirrors the old
 *   get_stats.button body.
 * @param {panel_interaction} interaction
 * @param {panel_ctx} ctx
 * @param {string} identifier
 * @returns {Promise<void>}
 */
export async function perform_get_stats(

  interaction: panel_interaction,
  ctx        : panel_ctx,
  identifier : string,

): Promise<void> {

  let __stats
  try {
    const r = await aegis.user_stats(ctx.api_key, ctx.panel.project_uuid!, identifier)
    __stats = r.stats
  } catch (err) {
    await reply_action_error(interaction, ctx, err, 'Get Stats', 'PB_STATS')
    return
  }

  const __key_md      = __stats.key ? `|| **${__stats.key}** ||` : '*no key on record*'
  const __hwid_status = __stats.fingerprint_set ? '**Assigned**' : '**No HWID**'
  const __reset_str   = __stats.last_reset_at ? `**<t:${__stats.last_reset_at}:R>**` : '**Never**'
  const __seen_str    = __stats.last_seen_at  ? `**<t:${__stats.last_seen_at}:R>**`  : '**Never executed**'
  const __expire_str  = __stats.key_expire    ? `**<t:${__stats.key_expire}:R>**`    : '**Never**'
  const __ban_str     = __stats.banned
    ? `**Yes${__stats.ban_reason ? ` — ${__stats.ban_reason}` : ''}**`
    : '**No**'

  const __lines: string[] = [
    `- Total Executions: **${__stats.total_executions ?? 0}x**`,
    `- Active Sessions: **${__stats.active_sessions ?? 0}**`,
    `- HWID Status: ${__hwid_status}`,
    `- Key: ${__key_md}`,
    `- Total HWID Resets: **${__stats.total_resets ?? 0}**`,
    `- Last Reset: ${__reset_str}`,
    `- Last Seen: ${__seen_str}`,
    `- Last Executor: **${__stats.last_executor ?? '—'}**`,
    `- Expires At: ${__expire_str}`,
    `- Banned: ${__ban_str}`,
  ]
  if (__stats.user_note) __lines.push(`- Note: ${__stats.user_note}`)

  await interaction.editReply({
    ...component.build_message({
      components: [
        component.container({
          components: [component.text('## Your Execution Statistics')],
        }),
        component.container({
          components: [
            component.section({
              content  : __lines,
              accessory: component.thumbnail(interaction.user.displayAvatarURL({ size: 256 })),
            }),
          ],
        }),
      ],
    }),
  })

}
