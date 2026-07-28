import { get_redis } from '@core/cache/redis'

// - stateful binding for the reward wire session_token (`st`). wire_crypto derives the AES key      - \\
// - from `st` STATELESSLY (HMAC(BOOTSTRAP_SECRET, 'rwd-v1:'+st)), so before this module a token      - \\
// - that once passed Turnstile stayed valid forever, for any reward, from any IP, for unlimited      - \\
// - /i + /s + /f calls. one captcha solve = unlimited key farming.                                    - \\
// -                                                                                                    - \\
// - what we add: /b registers the token AFTER Turnstile passes, bound to (reward_id, ip_prefix_hash)   - \\
// - with a 30-min TTL. /i, /s, /f assert that binding. /s additionally burns a single-use marker, so   - \\
// - one solve mints at most one reward_clicks row.                                                      - \\
// -                                                                                                      - \\
// - REDIS-DOWN POLICY: 'unavailable' (never 'invalid'). callers log and continue — degrading to the      - \\
// - pre-existing stateless behaviour. redis.ts's stated design goal is that the app runs without Redis,  - \\
// - and a hard fail here would take the whole reward funnel offline on a cache blip.                      - \\

const __session_key = (st: string) => `rwd:ses:${st}`
const __start_key   = (st: string) => `rwd:ses:${st}:s`
const __ttl_s       = 30 * 60

export type session_verdict = 'ok' | 'invalid' | 'unavailable'

interface __session_record {
  reward_id     : string
  ip_prefix_hash: string
  issued_at_ms  : number
}

/**
 * @description register a freshly minted session_token after the Turnstile gate passed at /b. binds
 *   the token to one reward and one network prefix for __ttl_s seconds.
 * @param {string} st              64-hex session token from wire.gen_session_token
 * @param {string} reward_id       the reward the token was minted for
 * @param {string} ip_prefix_hash  hashed /24-or-/64 prefix of the solving client
 * @returns {Promise<boolean>}     true when the binding was stored; false when Redis is unavailable
 */
export async function session_issue(st: string, reward_id: string, ip_prefix_hash: string): Promise<boolean> {

  const redis = get_redis()
  if (!redis) return false
  const rec: __session_record = { reward_id, ip_prefix_hash, issued_at_ms: Date.now() }
  try {
    await redis.set(__session_key(st), JSON.stringify(rec), 'EX', __ttl_s)
    return true
  } catch {
    return false
  }

}

/**
 * @description assert that `st` is a live token issued by /b for THIS reward from THIS network
 *   prefix. every rejection cause collapses into one 'invalid' verdict so a prober can't tell
 *   "unknown token" from "wrong reward" from "wrong network".
 * @param {string} st              64-hex session token carried by the request
 * @param {string} reward_id       reward resolved from the URL
 * @param {string} ip_prefix_hash  hashed prefix of the current caller
 * @returns {Promise<session_verdict>}
 */
export async function session_assert(st: string, reward_id: string, ip_prefix_hash: string): Promise<session_verdict> {

  const redis = get_redis()
  if (!redis) return 'unavailable'
  let raw: string | null
  try {
    raw = await redis.get(__session_key(st))
  } catch {
    return 'unavailable'
  }
  if (!raw) return 'invalid'
  try {
    const rec = JSON.parse(raw) as Partial<__session_record>
    if (rec.reward_id      !== reward_id)      return 'invalid'
    if (rec.ip_prefix_hash !== ip_prefix_hash) return 'invalid'
    return 'ok'
  } catch {
    return 'invalid'
  }

}

/**
 * @description burn the one-and-only /s allowed for this token. atomic via SET NX, so two racing
 *   /s calls can never both win. /i and /f deliberately do NOT consume — they are bound to a
 *   session that is already accounted for by its single click row.
 * @param {string} st  64-hex session token
 * @returns {Promise<session_verdict>} 'ok' on first use, 'invalid' on reuse, 'unavailable' on Redis down
 */
export async function session_consume_start(st: string): Promise<session_verdict> {

  const redis = get_redis()
  if (!redis) return 'unavailable'
  try {
    const res = await redis.set(__start_key(st), '1', 'EX', __ttl_s, 'NX')
    return res === 'OK' ? 'ok' : 'invalid'
  } catch {
    return 'unavailable'
  }

}

/**
 * @description drop a session binding early. used by the self-test to simulate expiry without
 *   waiting out the TTL; no production call site.
 * @param {string} st  64-hex session token
 * @returns {Promise<void>}
 */
export async function session_revoke(st: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    await redis.del(__session_key(st), __start_key(st))
  } catch {
    // - swallow - \\
  }

}
