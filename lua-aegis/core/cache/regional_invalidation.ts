import type { Redis }                       from 'ioredis'
import { get_redis }                        from '@core/cache/redis'
import { __REGIONAL_INVALIDATE_CHANNEL,
         is_regional_auth,
         type invalidate_event }            from '@core/cache/regional_publish'
import { script_cache_invalidate }          from '@core/cache/script_cache'
import { project_settings_cache_invalidate } from '@core/cache/project_settings_cache'

// - cross-region cache invalidation — SUBSCRIBE side. dipanggil sekali per proses dari server.ts boot - \\
// - (start_regional_invalidation_subscriber). pakai koneksi subscriber DEDIKASI sendiri (BUKAN reuse  - \\
// - get_redis_subscriber yg udah dipake exec_log — handler-nya di server.ts gak filter channel, jadi  - \\
// - reuse bakal bocorin event invalidasi ke stream dashboard operator). tiap event masuk nge-evict     - \\
// - cache lokal box ini via *_cache_invalidate(id, false) — `false` = JANGAN re-publish (anti          - \\
// - echo-storm lintas box). no-op tanpa Redis / tanpa regional_auth.                                    - \\

let __sub    : Redis | null = null
let __started: boolean      = false

/**
 * @description start subscriber invalidasi lintas-region SEKALI per proses. tiap event yg masuk
 *   nge-evict cache lokal box ini (tanpa re-publish). no-op kalau regional_auth OFF atau Redis absent.
 *   niru __ensure_exec_log_subscriber di server.ts, tapi koneksi dedikasi + filter channel.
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
        // - propagate=false: evict lokal aja, JANGAN re-publish (cegah echo-storm lintas box). - \\
        if (__event.kind === 'project_settings') await project_settings_cache_invalidate(__event.id, false)
        else if (__event.kind === 'script')      await script_cache_invalidate(__event.id, false)
      } catch {
        // - drop frame malformed. - \\
      }
    })()
  })

}
