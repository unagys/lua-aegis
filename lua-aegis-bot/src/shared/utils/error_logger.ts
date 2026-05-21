import { Client, TextBasedChannel } from 'discord.js'
import * as component                from '@utils/components'
import { theme }                     from '@utils/theme'
import { logger }                    from '@utils/logger'
import { cfg }                       from '@startup/config'

// - error logger — always logs to console, and (when ERROR_LOG_CHANNEL_ID is set) also posts the     - \\
// - error context to that Discord channel. channel handle is cached for 5 min. never throws.          - \\

const __channel_cache_ttl_ms = 5 * 60 * 1000

let __cached_channel    : TextBasedChannel | null = null
let __cached_channel_at : number                  = 0

/**
 * @description log an error to console + (optionally) to the configured ERROR_LOG_CHANNEL_ID.
 *   never throws — failures during logging are swallowed.
 * @param {Client} client
 * @param {Error} error
 * @param {string} context - short label, e.g. "cmd:account"
 * @param {Record<string, unknown>} [additional_info] - extra fields (user_id, guild_id, etc.)
 * @returns {Promise<void>}
 */
export async function log_error(

  client          : Client,
  error           : Error,
  context         : string,
  additional_info?: Record<string, unknown>,

): Promise<void> {

  logger.error(context, `${error.name}: ${error.message}`, additional_info ?? {})
  if (error.stack) logger.error(context, error.stack.split('\n').slice(0, 8).join('\n'))

  if (!cfg.error_log_channel_id) return

  try {

    const __now = Date.now()
    if (!__cached_channel || __now - __cached_channel_at > __channel_cache_ttl_ms) {
      const fetched = await client.channels.fetch(cfg.error_log_channel_id).catch(() => null)
      if (fetched && fetched.isTextBased()) {
        __cached_channel    = fetched as TextBasedChannel
        __cached_channel_at = __now
      } else {
        return
      }
    }

    const ch = __cached_channel
    if (!ch || !('send' in ch)) return

    const __error_block = '```js\n'   + JSON.stringify({ name: error.name, message: error.message }, null, 2) + '\n```'
    const __stack_block = '```js\n'   + (error.stack ?? 'No stack available').split('\n').slice(0, 12).join('\n') + '\n```'
    const __info_block  = '```json\n' + JSON.stringify(additional_info ?? {}, null, 2) + '\n```'

    await ch.send(component.build_message({
      components: [
        component.container([
          component.text(`## Error in ${context}`),
          component.divider(),
          component.text(`**Time:** <t:${Math.floor(Date.now() / 1000)}:F>`),
          component.text(`**Error:**\n${__error_block}`),
          component.text(`**Stack:**\n${__stack_block}`),
          component.text(`**Context:**\n${__info_block}`),
        ], { accent_color: theme.err }),
      ],
    }))

  } catch {
    // - silent fail; we already logged to console - \\
  }

}
