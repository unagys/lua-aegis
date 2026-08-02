import { get_redis } from '@core/cache/redis'

// - cross-region cache invalidation publisher. this leaf module imports only Redis to avoid cycles - \\
// - when server.ts loads it transitively. each region uses its own local cache, so one shared pub/sub - \\
// - channel distributes script and project invalidations to every subscribed process. - \\

export const __REGIONAL_INVALIDATE_CHANNEL = 'regional:invalidate'

// - extend this union when a new process-local hot-path cache needs cross-region eviction. - \\
export type invalidate_kind = 'project_settings' | 'script'

export interface invalidate_event {
  kind: invalidate_kind
  id  : string
}

/**
 * @description return whether cross-region invalidation is enabled. reads process.env directly and
 *   per call because server.ts evaluates this import graph before Next loads environment files.
 * @returns {boolean}
 */
export function is_regional_auth(): boolean {

  return process.env.REGIONAL_AUTH === '1'

}

/**
 * @description broadcast one best-effort cache eviction event to every regional process. callers
 *   still evict their local cache first; TTL remains the safety net when publish fails.
 * @param {invalidate_kind} kind - entity kind (project_settings | script)
 * @param {string} id - id entity (project_id / script_id)
 * @returns {void}
 */
export function publish_invalidate(kind: invalidate_kind, id: string): void {

  if (!is_regional_auth()) return
  const __redis = get_redis()
  if (!__redis) return

  void __redis
    .publish(__REGIONAL_INVALIDATE_CHANNEL, JSON.stringify({ kind, id } satisfies invalidate_event))
    .catch(() => {})

}

/**
 * @description publish an invalidation and fail unless at least one production process acknowledged
 *   the channel subscription. intended for guarded maintenance workflows that cannot accept TTL-only
 *   cache convergence.
 * @param {invalidate_kind} kind
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function publish_invalidate_strict(kind: invalidate_kind, id: string): Promise<void> {

  if (!is_regional_auth()) throw new Error('regional cache invalidation is disabled')
  const __redis = get_redis()
  if (!__redis) throw new Error('regional cache invalidation requires Redis')

  let __timeout: ReturnType<typeof setTimeout> | null = null
  const __subscribers = await Promise.race([
    __redis.publish(
      __REGIONAL_INVALIDATE_CHANNEL,
      JSON.stringify({ kind, id } satisfies invalidate_event),
    ),
    new Promise<never>((_resolve, reject) => {
      __timeout = setTimeout(() => reject(new Error('production cache invalidation acknowledgement timed out')), 5000)
    }),
  ]).finally(() => {
    if (__timeout) clearTimeout(__timeout)
  })
  if (__subscribers < 1) throw new Error('no production cache invalidation subscriber acknowledged the event')

}
