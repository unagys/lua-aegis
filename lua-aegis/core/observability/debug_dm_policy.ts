import { get_redis }         from '@core/cache/redis'
import type { debug_record } from './debug_types'

// - anti-spam gate buat lapis DM. event high-signal yang sama (signature sama) cuma di-DM sekali       - \\
// - per window; sisanya di-suppress + dihitung, jumlahnya dibawa pas DM berikutnya. tanpa Redis nggak  - \\
// - bisa dedup → izinkan kirim (debug_dm punya throttle global sendiri sebagai jaring kedua).           - \\

const __DEDUP_PREFIX     = 'dbglog:dm:dedup:'
const __SUPP_PREFIX      = 'dbglog:dm:supp:'
const __DEFAULT_WINDOW_S = 600

export interface dm_decision {
  should_send     : boolean
  suppressed_count: number       // - events suppressed since the last send (0 on first / no-redis)    - \\
}

function __window_s(): number {

  const __raw = parseInt(process.env.DEBUG_DM_DEDUP_S ?? '', 10)
  return Number.isFinite(__raw) && __raw > 0 ? __raw : __DEFAULT_WINDOW_S

}

// - non-crypto stable hash (cyrb53). cuma dipakai buat key dedup Redis, jadi nggak butuh sha256 —    - \\
// - bonusnya nggak narik node:crypto ke edge runtime (instrumentation.onRequestError ke-bundle edge). - \\
function __cyrb53(str: string, seed: number): number {

  let __h1 = 0xdeadbeef ^ seed
  let __h2 = 0x41c6ce57 ^ seed
  for (let i = 0; i < str.length; i++) {
    const __ch = str.charCodeAt(i)
    __h1 = Math.imul(__h1 ^ __ch, 2654435761)
    __h2 = Math.imul(__h2 ^ __ch, 1597334677)
  }
  __h1 = Math.imul(__h1 ^ (__h1 >>> 16), 2246822507) ^ Math.imul(__h2 ^ (__h2 >>> 13), 3266489909)
  __h2 = Math.imul(__h2 ^ (__h2 >>> 16), 2246822507) ^ Math.imul(__h1 ^ (__h1 >>> 13), 3266489909)
  return 4294967296 * (2097151 & __h2) + (__h1 >>> 0)

}

/**
 * @description stable dedup signature for an event: domain + event + code + primary identity
 *   (discord_id ?? visitor_id ?? ip_hash ?? endpoint). hashed + truncated to keep the key short.
 * @param {debug_record} record
 * @returns {string}
 */
export function debug_signature(record: debug_record): string {

  const __id  = record.identity ?? {}
  const __who = __id.discord_id ?? __id.visitor_id ?? __id.ip_hash ?? record.endpoint ?? ''
  const __raw = `${record.domain}|${record.event}|${record.code ?? ''}|${__who}`
  const __a   = __cyrb53(__raw, 0).toString(16).padStart(14, '0')
  const __b   = __cyrb53(__raw, 0x9e3779b1).toString(16).padStart(14, '0')
  return (__a + __b).slice(0, 24)

}

/**
 * @description decide whether to DM this record. first occurrence of a signature in the window →
 *   send (carrying any count suppressed during the prior window). repeats → suppress + increment.
 *   any Redis failure falls OPEN (send) so a broken cache never silences alerts.
 * @param {debug_record} record
 * @returns {Promise<dm_decision>}
 */
export async function should_dm(record: debug_record): Promise<dm_decision> {

  const __redis = get_redis()
  if (!__redis) return { should_send: true, suppressed_count: 0 }

  const __sig    = debug_signature(record)
  const __window = __window_s()
  const __dedup  = `${__DEDUP_PREFIX}${__sig}`
  const __supp   = `${__SUPP_PREFIX}${__sig}`

  try {
    const __set = await __redis.set(__dedup, '1', 'EX', __window, 'NX')
    if (__set === 'OK') {
      // - first in window → send. carry forward any count accrued during the prior window. - \\
      const __raw = await __redis.get(__supp).catch(() => null)
      if (__raw) await __redis.del(__supp).catch(() => {})
      const __n = __raw ? parseInt(__raw, 10) : 0
      return { should_send: true, suppressed_count: Number.isFinite(__n) ? __n : 0 }
    }
    // - already sent this window → suppress + count (capped lifetime via the window TTL). - \\
    await __redis.incr(__supp).catch(() => {})
    await __redis.expire(__supp, __window).catch(() => {})
    return { should_send: false, suppressed_count: 0 }
  } catch {
    return { should_send: true, suppressed_count: 0 }
  }

}
