import { get_redis } from '@core/cache/redis'

// - client attestation replayed at /ads/callback.                                                     - \\
// -                                                                                                    - \\
// - the fingerprint collected at /init is a ONE-SHOT snapshot taken before the visitor ever leaves      - \\
// - our page. a bypass tool that stays dormant through /init and only activates later passes it         - \\
// - untouched. this module closes that window: the landing page re-runs a cheap probe set immediately   - \\
// - before each hop out to a provider and posts the verdict here. Present hostile evidence blocks; a    - \\
// - missing record follows the configured posture so ordinary webview/network loss is not misclassified. - \\
// -                                                                                                      - \\
// - it is NOT a signature: the client can lie about what it saw. what it cannot do is produce an          - \\
// - attestation for a click_token it does not hold (httpOnly cookie) from a different network prefix      - \\
// - or browser. so a captured-tuple replay from another machine has no record at all, exactly like        - \\
// - the step-dispatch proof next door.                                                                     - \\
// -                                                                                                          - \\
// - keyed by (click_token, checkpoint position) because the landing client addresses checkpoints by          - \\
// - position; the callback resolves the same position from the checkpoint row. TTL matches the step          - \\
// - nonce so a slow flow can't outlive its own proof.                                                        - \\

const __key   = (click_token: string, position: number) => `rwd:at:${click_token}:${position}`
const __ttl_s = 70 * 60

export interface attest_record {
  at_ms         : number
  webdriver     : boolean
  userscript    : boolean
  tells         : string[]
  ip_prefix_hash: string
  ua_hash       : string
}

/**
 * @description whether attestation is enforced. default ON; REWARDS_ATTEST=off is the incident
 *   escape hatch, mirroring how the userscript-defense kill switch is spelled.
 * @returns {boolean}
 */
export function attest_enabled(): boolean {

  return process.env.REWARDS_ATTEST !== 'off'

}

/**
 * @description whether a MISSING attestation record should fail closed. default OFF, because the
 *   client POST to /a is a best-effort beacon fired on the way out to the provider — in-app
 *   webviews, content blockers and flaky mobile networks drop it without any bypass involved, and
 *   blocking on absence turns every one of those visitors into a false "bypass detected". a record
 *   that is PRESENT and reports webdriver / userscript still blocks regardless of this flag.
 *   set REWARDS_ATTEST=strict to also block on absence.
 * @returns {boolean}
 */
export function attest_strict(): boolean {

  return process.env.REWARDS_ATTEST === 'strict'

}

/**
 * @description store the client's pre-hop attestation for one checkpoint.
 *   best-effort: a Redis failure returns false and the callback side decides the posture.
 * @param {string}        click_token  session click token
 * @param {number}        position     checkpoint position the visitor is about to enter
 * @param {attest_record} rec          verdict plus dispatch-time binding material
 * @returns {Promise<boolean>} true when stored
 */
export async function attest_put(click_token: string, position: number, rec: attest_record): Promise<boolean> {

  const redis = get_redis()
  if (!redis) return false
  try {
    await redis.set(__key(click_token, position), JSON.stringify(rec), 'EX', __ttl_s)
    return true
  } catch {
    return false
  }

}

/**
 * @description read the attestation without consuming it. returns 'unavailable' when Redis is down
 *   so the probe can pick a posture instead of blanket-blocking every visitor on an infra blip.
 * @param {string} click_token
 * @param {number} position
 * @returns {Promise<attest_record | null | 'unavailable'>} null means "never attested"
 */
export async function attest_peek(click_token: string, position: number): Promise<attest_record | null | 'unavailable'> {

  const redis = get_redis()
  if (!redis) return 'unavailable'
  let raw: string | null
  try {
    raw = await redis.get(__key(click_token, position))
  } catch {
    return 'unavailable'
  }
  if (!raw) return null
  try {
    const rec = JSON.parse(raw) as Partial<attest_record>
    if (typeof rec.at_ms !== 'number') return null
    return {
      at_ms         : rec.at_ms,
      webdriver     : rec.webdriver  === true,
      userscript    : rec.userscript === true,
      tells         : Array.isArray(rec.tells) ? rec.tells.filter((t): t is string => typeof t === 'string').slice(0, 12) : [],
      ip_prefix_hash: typeof rec.ip_prefix_hash === 'string' ? rec.ip_prefix_hash : '',
      ua_hash       : typeof rec.ua_hash        === 'string' ? rec.ua_hash        : '',
    }
  } catch {
    return null
  }

}

/**
 * @description drop the attestation once its checkpoint is banked. keeps a completed checkpoint's
 *   proof from being reused by a later hop on the same session.
 * @param {string} click_token
 * @param {number} position
 * @returns {Promise<void>}
 */
export async function attest_consume(click_token: string, position: number): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    await redis.del(__key(click_token, position))
  } catch {
    // - swallow - \\
  }

}
