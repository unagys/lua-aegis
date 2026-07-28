import { get_redis } from '@core/cache/redis'

// - proof that WE actually dispatched this visitor to the provider for this checkpoint.              - \\
// -                                                                                                   - \\
// - replaces the sv-hmac probe, which never worked: the callback destination handed to providers      - \\
// - is static per checkpoint and carries no ?sig=, so callback_sig was always undefined. even if it   - \\
// - were populated, a STATIC signature on a STATIC URL proves nothing — whoever has the URL has the   - \\
// - signature. the fix is state we hold ourselves, not a signature the attacker also holds.           - \\
// -                                                                                                    - \\
// - /p/[idx] writes a record right before the 302 out to the provider; /ads/callback requires it,       - \\
// - checks age + ip prefix + ua hash, and the controller deletes it once the completion row lands.      - \\
// - a capture-replay attacker firing /ads/callback from recorded tuples never passes through /p/N on    - \\
// - their new click, so they have no record and are blocked without relying on timing heuristics.        - \\
// -                                                                                                       - \\
// - TTL matches the in_progress -> abandoned janitor (70 min) so a slow multi-checkpoint flow can't       - \\
// - outlive its own proof.                                                                                 - \\

const __key   = (click_token: string, checkpoint_id: string) => `rwd:si:${click_token}:${checkpoint_id}`
const __ttl_s = 70 * 60

export interface step_nonce_record {
  issued_at_ms  : number
  ip_prefix_hash: string
  ua_hash       : string
}

/**
 * @description record that the visitor was dispatched to the provider for this checkpoint.
 *   best-effort: a Redis failure returns false and the callback side decides the posture.
 * @param {string}            click_token    session click token
 * @param {string}            checkpoint_id  checkpoint being entered
 * @param {step_nonce_record} rec            dispatch-time binding material
 * @returns {Promise<boolean>} true when stored
 */
export async function step_nonce_issue(
  click_token  : string,
  checkpoint_id: string,
  rec          : step_nonce_record,
): Promise<boolean> {

  const redis = get_redis()
  if (!redis) return false
  try {
    await redis.set(__key(click_token, checkpoint_id), JSON.stringify(rec), 'EX', __ttl_s)
    return true
  } catch {
    return false
  }

}

/**
 * @description read the dispatch record without consuming it. returns 'unavailable' when Redis is
 *   down so the probe can apply a per-checkpoint posture instead of blanket-blocking.
 * @param {string} click_token
 * @param {string} checkpoint_id
 * @returns {Promise<step_nonce_record | null | 'unavailable'>} null means "never dispatched"
 */
export async function step_nonce_peek(
  click_token  : string,
  checkpoint_id: string,
): Promise<step_nonce_record | null | 'unavailable'> {

  const redis = get_redis()
  if (!redis) return 'unavailable'
  let raw: string | null
  try {
    raw = await redis.get(__key(click_token, checkpoint_id))
  } catch {
    return 'unavailable'
  }
  if (!raw) return null
  try {
    const rec = JSON.parse(raw) as Partial<step_nonce_record>
    if (typeof rec.issued_at_ms !== 'number') return null
    return {
      issued_at_ms  : rec.issued_at_ms,
      ip_prefix_hash: typeof rec.ip_prefix_hash === 'string' ? rec.ip_prefix_hash : '',
      ua_hash       : typeof rec.ua_hash        === 'string' ? rec.ua_hash        : '',
    }
  } catch {
    return null
  }

}

/**
 * @description consume the dispatch record. called AFTER the completion row is persisted, not at
 *   probe time: a provider verify that fails transiently must leave the visitor able to retry, and
 *   once the completion row exists the callback short-circuits into the idempotent replay path
 *   before the probe runs — so single-use still holds.
 * @param {string} click_token
 * @param {string} checkpoint_id
 * @returns {Promise<void>}
 */
export async function step_nonce_consume(click_token: string, checkpoint_id: string): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    await redis.del(__key(click_token, checkpoint_id))
  } catch {
    // - swallow - \\
  }

}
