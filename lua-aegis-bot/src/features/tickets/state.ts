import { Client, ThreadChannel }                       from 'discord.js'
import { cfg }                                          from '@startup/config'
import { logger, log_error }                            from '@utils'
import { ticket_type, ticket_meta, is_ticket_type }     from '@bot/features/tickets/ticket.config'

// - stateless ticket tracking: discord is the source of truth, these maps are just a runtime cache  - \\
// - rebuilt from active threads on startup (rebuild_from_discord). no database.                       - \\

const __tickets     : Map<string, ticket_meta>              = new Map() // - thread_id -> meta            - \\
const __open_by_user: Map<ticket_type, Map<string, string>> = new Map() // - type -> (owner_id -> thread) - \\

/**
 * @description get-or-create the owner→thread map for a ticket type
 * @param {ticket_type} type
 * @returns {Map<string, string>}
 */
function __user_map(type: ticket_type): Map<string, string> {

  let map = __open_by_user.get(type)
  if (!map) { map = new Map(); __open_by_user.set(type, map) }
  return map

}

/**
 * @description add a ticket to the runtime cache
 * @param {ticket_meta} meta
 * @returns {void}
 */
export function register_ticket(meta: ticket_meta): void {

  __tickets.set(meta.thread_id, meta)
  __user_map(meta.type).set(meta.owner_id, meta.thread_id)

}

/**
 * @description remove a ticket from the runtime cache
 * @param {string} thread_id
 * @returns {void}
 */
export function unregister_ticket(thread_id: string): void {

  const meta = __tickets.get(thread_id)
  if (meta) __user_map(meta.type).delete(meta.owner_id)
  __tickets.delete(thread_id)

}

/**
 * @description look up a cached ticket by its thread id
 * @param {string} thread_id
 * @returns {ticket_meta | undefined}
 */
export function get_ticket(thread_id: string): ticket_meta | undefined {

  return __tickets.get(thread_id)

}

/**
 * @description thread id of a user's open ticket of this type, if any (the one-per-user guard)
 * @param {ticket_type} type
 * @param {string} owner_id
 * @returns {string | undefined}
 */
export function user_open_thread(type: ticket_type, owner_id: string): string | undefined {

  return __user_map(type).get(owner_id)

}

/**
 * @description immutably patch a cached ticket; returns the new meta or undefined if not cached
 * @param {string} thread_id
 * @param {Partial<ticket_meta>} patch
 * @returns {ticket_meta | undefined}
 */
export function update_ticket(thread_id: string, patch: Partial<ticket_meta>): ticket_meta | undefined {

  const cur = __tickets.get(thread_id)
  if (!cur) return undefined
  const next = { ...cur, ...patch }
  __tickets.set(thread_id, next)
  return next

}

/**
 * @description reconstruct ticket meta from a live thread by reading its pinned welcome message.
 *   type comes from the thread-name prefix, owner from the welcome content. both are pulled from the
 *   serialized component tree (Component V2 text lives in components, not the empty `content` field,
 *   so `message.mentions` is unreliable here). returns null when the thread isn't one of ours.
 *   used by both startup rebuild and reopen.
 * @param {ThreadChannel} thread
 * @returns {Promise<ticket_meta | null>}
 */
export async function reconstruct_meta(thread: ThreadChannel): Promise<ticket_meta | null> {

  const name_match = /^(support|purchase)-/.exec(thread.name)
  if (!name_match || !is_ticket_type(name_match[1])) return null

  const pinned = await thread.messages.fetchPinned().catch(() => null)
  if (!pinned) return null

  const self_id = thread.client.user?.id
  const welcome = pinned.find(msg =>
    msg.author?.id === self_id && JSON.stringify(msg.components ?? []).includes('ticket:close:'),
  )
  if (!welcome) return null

  // - first real user mention in the welcome is the owner; neutralized mentions in user input        - \\
  // - (e.g. "<@​123>") have a zero-width space after '@' and won't match.                              - \\
  const blob     = JSON.stringify(welcome.components ?? [])
  const owner_id = /<@!?(\d+)>/.exec(blob)?.[1]
  if (!owner_id) return null

  return {
    type     : name_match[1],
    thread_id: thread.id,
    owner_id,
    open_time: Math.floor((thread.createdTimestamp ?? Date.now()) / 1000),
  }

}

/**
 * @description rebuild the runtime cache from discord on startup: scan active threads in every
 *   command guild and restore any that are ours. best-effort — failures are logged, not thrown.
 * @param {Client} client
 * @returns {Promise<void>}
 */
export async function rebuild_from_discord(client: Client): Promise<void> {

  let restored = 0

  for (const guild_id of cfg.command_guild_ids) {
    try {
      const guild  = await client.guilds.fetch(guild_id)
      const active = await guild.channels.fetchActiveThreads()

      // - reconstruct all threads concurrently; discord.js queues + rate-limits the REST calls - \\
      const metas = await Promise.all(
        [...active.threads.values()].map(thread => reconstruct_meta(thread).catch(() => null)),
      )
      for (const meta of metas) if (meta) { register_ticket(meta); restored++ }
    } catch (err) {
      await log_error(client, err instanceof Error ? err : new Error(String(err)), 'ticket:rebuild', { guild_id })
    }
  }

  logger.info('TICKETS', `restored ${restored} open ticket(s) from discord`)

}
