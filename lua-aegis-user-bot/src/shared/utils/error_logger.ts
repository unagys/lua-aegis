import { Client, TextBasedChannel } from 'discord.js'
import * as component                from './components'

// - error logger — posts uncaught error context to optional Discord channel + always to console. - \\
// - channel id read from ERROR_LOG_CHANNEL_ID env var; if unset, only console output happens.    - \\

const __channel_id            = process.env.ERROR_LOG_CHANNEL_ID
const __channel_cache_ttl_ms  = 5 * 60 * 1000

let __cached_channel    : TextBasedChannel | null = null
let __cached_channel_at : number                  = 0

/**
 * @description log an error to console + (optionally) to ERROR_LOG_CHANNEL_ID.
 *   never throws — failures during logging are swallowed silently.
 * @param {Client}  client
 * @param {Error}   error
 * @param {string}  context - short label, e.g. "Login Command"
 * @param {object?} additional_info - extra fields (user, guild, command, etc.)
 * @returns {Promise<void>}
 */
export async function log_error(

  client          : Client,
  error           : Error,
  context         : string,
  additional_info?: Record<string, unknown>,

): Promise<void> {

  console.log(`[ - ${context} - ] ${error.name}: ${error.message}`, additional_info ?? {})
  if (error.stack) console.log(error.stack.split('\n').slice(0, 8).join('\n'))

  if (!__channel_id) return

  try {

    const __now = Date.now()
    if (!__cached_channel || __now - __cached_channel_at > __channel_cache_ttl_ms) {
      const fetched = await client.channels.fetch(__channel_id).catch(() => null)
      if (fetched && fetched.isTextBased()) {
        __cached_channel    = fetched as TextBasedChannel
        __cached_channel_at = __now
      } else {
        return
      }
    }

    const ch = __cached_channel
    if (!ch || !('send' in ch)) return

    const __error_block = '```js\n' + JSON.stringify({ name: error.name, message: error.message }, null, 2) + '\n```'
    const __stack_block = '```js\n' + (error.stack ?? 'No stack available').split('\n').slice(0, 12).join('\n') + '\n```'
    const __info_block  = '```json\n' + JSON.stringify(additional_info ?? {}, null, 2) + '\n```'

    await ch.send({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text(`## Error in ${context}`),
              component.divider(2),
              component.text(`**Time:** <t:${Math.floor(Date.now() / 1000)}:F>`),
              component.text(`**Error:**\n${__error_block}`),
              component.text(`**Stack:**\n${__stack_block}`),
              component.text(`**Context:**\n${__info_block}`),
            ],
          }),
        ],
      }),
    })

  } catch {
    // - silent fail; we already logged to console - \\
  }

}
