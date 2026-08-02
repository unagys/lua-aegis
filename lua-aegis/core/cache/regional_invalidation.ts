import type { Redis }                       from 'ioredis'
import { get_redis }                        from '@core/cache/redis'
import { __REGIONAL_INVALIDATE_CHANNEL,
         is_regional_auth,
         type invalidate_event }            from '@core/cache/regional_publish'
import { script_cache_invalidate }          from '@core/cache/script_cache'
import { invalidate_bootstrap_cache }       from '@core/cache/bootstrap_cache'
import { project_settings_cache_invalidate } from '@core/cache/project_settings_cache'

// - cross-region cache invalidation subscriber. server.ts starts one dedicated subscriber connection - \\
// - per process. received events evict only local caches and never republish, preventing echo loops. - \\

let __sub    : Redis | null = null
let __started: boolean      = false

/**
 * @description start one cross-region invalidation subscriber per process. each valid event evicts
 *   local caches without republishing. no-op when regional auth or Redis is unavailable.
 * @returns {void}
 */
export function start_regional_invalidation_subscriber(): void {

  if (__started) return
  if (!is_regional_auth()) return
  const __base = get_redis()
  if (!__base) return

  try {
    __sub = __base.duplicate()
  } catch (e) {
    console.log('[ - REGIONAL - ] subscriber init failed:', (e as Error).message)
    return
  }
  __started = true

  __sub.on('error', (err: Error) => console.log('[ - REGIONAL - ] subscriber error:', err.message))
  __sub.subscribe(__REGIONAL_INVALIDATE_CHANNEL).catch((e: Error) =>
    console.log('[ - REGIONAL - ] invalidate subscribe failed:', e.message))

  __sub.on('message', (__channel: string, __payload: string) => {
    if (__channel !== __REGIONAL_INVALIDATE_CHANNEL) return
    void (async () => {
      try {
        const __event = JSON.parse(__payload) as invalidate_event
        if (!__event || typeof __event.id !== 'string') return
        // - propagate=false prevents a cross-region echo loop. - \\
        if (__event.kind === 'project_settings') await project_settings_cache_invalidate(__event.id, false)
        else if (__event.kind === 'script') {
          await script_cache_invalidate(__event.id, false)
          invalidate_bootstrap_cache(__event.id)
        }
      } catch {
        // - drop malformed frames. - \\
      }
    })()
  })

}
