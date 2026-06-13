import { get_redis } from '@core/cache/redis'

// - cross-region cache invalidation — PUBLISH side. leaf module (cuma import redis, NO @/lib/env, NO   - \\
// - cache imports) biar gak ada import-cycle DAN aman ke-import (transitif) ke server.ts. tiap box     - \\
// - regional (us/eu/sg) punya Redis sendiri, jadi cache lokal (script, project_settings) di-isi per-   - \\
// - region. pas dashboard di SG ngedit project/script, `del` lokalnya cuma kena Redis SG → box lain    - \\
// - masih nyajiin stale. fungsi ini broadcast event evict ke 1 channel; subscriber di tiap box         - \\
// - (regional_invalidation.ts) nge-evict cache lokalnya. ADITIF + flag-gated: regional_auth OFF →       - \\
// - no-op total (perilaku persis single-region hari ini). pola pub/sub niru core/cache/exec_log.ts.    - \\

export const __REGIONAL_INVALIDATE_CHANNEL = 'regional:invalidate'

// - entity yg punya cache lokal hot-path yg perlu evict lintas region. extend pas nambah cache baru. - \\
export type invalidate_kind = 'project_settings' | 'script'

export interface invalidate_event {
  kind: invalidate_kind
  id  : string
}

/**
 * @description true kalau REGIONAL_AUTH=1 di env proses. dibaca LANGSUNG dari process.env (BUKAN via
 *   @/lib/env) + per-call (bukan module-load): modul ini ke-import transitif ke server.ts (custom
 *   server) yg evaluasi import graph SEBELUM Next load .env — @/lib/env throw di sana (lihat catatan
 *   JWT_SECRET di server.ts). gate buat publish + subscriber.
 * @returns {boolean}
 */
export function is_regional_auth(): boolean {

  return process.env.REGIONAL_AUTH === '1'

}

/**
 * @description broadcast satu event evict cache ke semua box regional. ADITIF — caller tetap `del`
 *   cache lokalnya sendiri dulu; ini cuma nyebar ke region lain. no-op kalau regional_auth OFF atau
 *   Redis gak ada. fire-and-forget, gak pernah throw (publish gagal → TTL cache jadi safety-net).
 * @param {invalidate_kind} kind - jenis entity (project_settings | script)
 * @param {string} id - id entity (project_id / script_id)
 * @returns {void}
 */
export function publish_invalidate(kind: invalidate_kind, id: string): void {

  if (!is_regional_auth()) return
  const __redis = get_redis()
  if (!__redis) return

  void (async () => {
    try {
      await __redis.publish(__REGIONAL_INVALIDATE_CHANNEL, JSON.stringify({ kind, id } satisfies invalidate_event))
    } catch {
      // - non-fatal: invalidasi lintas-region best-effort. - \\
    }
  })()

}
