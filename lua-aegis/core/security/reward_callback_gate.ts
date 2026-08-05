import { get_redis } from '@core/cache/redis'

// - serializes one provider callback per (click, checkpoint). providers may issue duplicate callback - \\
// - requests before the first request persists its completion row. without this gate both requests   - \\
// - pass the idempotency check, then the loser sees a consumed nonce or provider token and blocks an  - \\
// - otherwise valid click.                                                                            - \\

const __lock_key       = (click_token: string, checkpoint_id: string) => `rwd:cb:${click_token}:${checkpoint_id}`
const __lock_ttl_s     = 30
const __wait_ms        = 25 * 1000
const __poll_ms        = 250
const __release_script = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
end
return 0
`

export type callback_gate_result =
  | { status: 'acquired'; owner_token: string }
  | { status: 'busy' }
  | { status: 'unavailable' }

export type callback_gate_wait_result = 'released' | 'timeout' | 'unavailable'

/**
 * @description acquire the per-click, per-checkpoint callback gate atomically.
 * @param {string} click_token
 * @param {string} checkpoint_id
 * @returns {Promise<callback_gate_result>}
 */
export async function callback_gate_acquire(
  click_token  : string,
  checkpoint_id: string,
): Promise<callback_gate_result> {

  const redis = get_redis()
  if (!redis) return { status: 'unavailable' }

  const owner_token = crypto.randomUUID()
  try {
    const result = await redis.set(
      __lock_key(click_token, checkpoint_id),
      owner_token,
      'EX',
      __lock_ttl_s,
      'NX',
    )
    return result === 'OK' ? { status: 'acquired', owner_token } : { status: 'busy' }
  } catch {
    return { status: 'unavailable' }
  }

}

/**
 * @description wait for the active callback owner to release its gate. callers re-check the durable
 *   completion row after release; the gate itself never decides whether the callback succeeded.
 * @param {string} click_token
 * @param {string} checkpoint_id
 * @returns {Promise<callback_gate_wait_result>}
 */
export async function callback_gate_wait(
  click_token  : string,
  checkpoint_id: string,
): Promise<callback_gate_wait_result> {

  const redis = get_redis()
  if (!redis) return 'unavailable'

  const key      = __lock_key(click_token, checkpoint_id)
  const deadline = Date.now() + __wait_ms
  while (Date.now() < deadline) {
    try {
      if ((await redis.exists(key)) === 0) return 'released'
    } catch {
      return 'unavailable'
    }
    await new Promise(resolve => setTimeout(resolve, __poll_ms))
  }
  return 'timeout'

}

/**
 * @description release a callback gate only when it is still owned by this request.
 * @param {string} click_token
 * @param {string} checkpoint_id
 * @param {string} owner_token
 * @returns {Promise<void>}
 */
export async function callback_gate_release(
  click_token  : string,
  checkpoint_id: string,
  owner_token  : string,
): Promise<void> {

  const redis = get_redis()
  if (!redis) return
  try {
    await redis.eval(__release_script, 1, __lock_key(click_token, checkpoint_id), owner_token)
  } catch {
    // - the lock expires automatically - \\
  }

}
