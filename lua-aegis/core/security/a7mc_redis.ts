import { createHash }       from 'node:crypto'
import { get_redis }        from '@core/cache/redis'
import type { a7mc_op }     from '@/models'

const __receipt_ttl_s = 180

const __limit_script = `
for index = 1, #KEYS do
  local count = redis.call('INCR', KEYS[index])
  if count == 1 then
    redis.call('PEXPIRE', KEYS[index], ARGV[(index - 1) * 2 + 2])
  end
  if count > tonumber(ARGV[(index - 1) * 2 + 1]) then
    return index
  end
end
return 0
`

const __replay_script = `
local existing = redis.call('GET', KEYS[1])
if not existing then
  local reserved = redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2], 'NX')
  if reserved then
    return {'new', ''}
  end
  existing = redis.call('GET', KEYS[1])
  if not existing then
    return {'unavailable', ''}
  end
end
if existing ~= ARGV[1] then
  return {'replay', ''}
end
local receipt = redis.call('GET', KEYS[2])
if receipt then
  return {'retry', receipt}
end
return {'pending', ''}
`

const __receipt_script = `
local existing = redis.call('GET', KEYS[1])
if existing and existing ~= ARGV[1] then
  return 0
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
return 1
`

export interface a7mc_redis_client {
  eval(command: string, key_count: number, ...args: (string | number)[]): Promise<unknown>
  pttl(key: string): Promise<number>
}

export interface a7mc_limit_bucket {
  kind    : string
  subject : string
  max     : number
  window_s: number
}

export type a7mc_limit_result =
  | { ok: true; retry_after_ms: 0 }
  | { ok: false; unavailable: boolean; retry_after_ms: number }

export type a7mc_replay_result =
  | { kind: 'new' }
  | { kind: 'retry'; response: Buffer }
  | { kind: 'pending' }
  | { kind: 'replay' }
  | { kind: 'unavailable' }

function hash_subject(kind: string, subject: string): string {

  return createHash('sha256').update(`${kind}\0${subject}`, 'utf8').digest('hex').slice(0, 32)

}

function redis_key(prefix: string, kind: string, subject: string): string {

  return `a7mc:${prefix}:${kind}:${hash_subject(kind, subject)}`

}

function client_or_null(client?: a7mc_redis_client | null): a7mc_redis_client | null {

  return client === undefined ? get_redis() : client

}

/**
 * @description consume all ext-only distributed fixed-window buckets atomically and fail closed.
 * @param {readonly a7mc_limit_bucket[]} buckets stacked request limits
 * @param {a7mc_redis_client|null} [client] injected test client
 * @returns {Promise<a7mc_limit_result>} allow, limit, or unavailable
 */
export async function a7mc_limit(
  buckets: readonly a7mc_limit_bucket[],
  client ?: a7mc_redis_client | null,
): Promise<a7mc_limit_result> {

  if (buckets.length === 0 || buckets.length > 8) return { ok: false, unavailable: false, retry_after_ms: 1_000 }
  for (const __bucket of buckets) {
    if (!__bucket.kind || !__bucket.subject || __bucket.max < 1 || __bucket.window_s < 1 || __bucket.window_s > 3600) {
      return { ok: false, unavailable: false, retry_after_ms: 1_000 }
    }
  }

  const __redis = client_or_null(client)
  if (!__redis) return { ok: false, unavailable: true, retry_after_ms: 1_000 }

  const __keys = buckets.map(bucket => redis_key('limit', bucket.kind, bucket.subject))
  const __args = buckets.flatMap(bucket => [bucket.max, bucket.window_s * 1000])
  try {
    const __blocked = Number(await __redis.eval(__limit_script, __keys.length, ...__keys, ...__args))
    if (__blocked === 0) return { ok: true, retry_after_ms: 0 }
    if (!Number.isInteger(__blocked) || __blocked < 1 || __blocked > __keys.length) {
      return { ok: false, unavailable: true, retry_after_ms: 1_000 }
    }
    const __ttl = await __redis.pttl(__keys[__blocked - 1])
    return { ok: false, unavailable: false, retry_after_ms: Math.max(1, Math.min(60_000, __ttl)) }
  } catch {
    return { ok: false, unavailable: true, retry_after_ms: 1_000 }
  }

}

/**
 * @description reserve an A7MC nonce and distinguish exact authenticated retries from replays.
 * @param {a7mc_op} op operation namespace
 * @param {string} nonce canonical request nonce
 * @param {Buffer} request_hash canonical request transcript hash
 * @param {a7mc_redis_client|null} [client] injected test client
 * @returns {Promise<a7mc_replay_result>} reservation state
 */
export async function a7mc_replay_begin(
  op          : a7mc_op,
  nonce       : string,
  request_hash: Buffer,
  client     ?: a7mc_redis_client | null,
): Promise<a7mc_replay_result> {

  if (request_hash.length !== 32) return { kind: 'replay' }
  const __redis = client_or_null(client)
  if (!__redis) return { kind: 'unavailable' }

  const __hash        = request_hash.toString('base64url')
  const __nonce_key   = redis_key('nonce', op, nonce)
  const __receipt_key = `a7mc:receipt:${__hash}`
  try {
    const __result = await __redis.eval(
      __replay_script,
      2,
      __nonce_key,
      __receipt_key,
      __hash,
      __receipt_ttl_s,
    )
    if (!Array.isArray(__result) || typeof __result[0] !== 'string') return { kind: 'unavailable' }
    if (__result[0] === 'new')     return { kind: 'new' }
    if (__result[0] === 'pending') return { kind: 'pending' }
    if (__result[0] === 'replay')  return { kind: 'replay' }
    if (__result[0] === 'retry' && typeof __result[1] === 'string') {
      const __response = Buffer.from(__result[1], 'base64')
      if (__response.length === 0 || __response.toString('base64') !== __result[1]) return { kind: 'unavailable' }
      return { kind: 'retry', response: __response }
    }
    return { kind: 'unavailable' }
  } catch {
    return { kind: 'unavailable' }
  }

}

/**
 * @description store the exact outer response bytes for authenticated retry replay.
 * @param {Buffer} request_hash canonical request hash
 * @param {Buffer} response exact AK1 response bytes
 * @param {a7mc_redis_client|null} [client] injected test client
 * @returns {Promise<boolean>} true only when Redis accepted the receipt
 */
export async function a7mc_store_receipt(
  request_hash: Buffer,
  response    : Buffer,
  client     ?: a7mc_redis_client | null,
): Promise<boolean> {

  if (request_hash.length !== 32 || response.length === 0 || response.length > 64 * 1024) return false
  const __redis = client_or_null(client)
  if (!__redis) return false
  try {
    const __stored = await __redis.eval(
      __receipt_script,
      1,
      `a7mc:receipt:${request_hash.toString('base64url')}`,
      response.toString('base64'),
      __receipt_ttl_s,
    )
    return Number(__stored) === 1
  } catch {
    return false
  }

}

/**
 * @description return the locked ext-only rate buckets for an operation.
 * @param {a7mc_op} op operation
 * @param {{ ip: string; license?: string; session_id?: string; device_id?: string }} subject request subjects
 * @returns {a7mc_limit_bucket[]} stacked exact limits
 */
export function a7mc_limit_buckets(
  op     : a7mc_op,
  subject: { ip: string; license?: string; session_id?: string; device_id?: string },
): a7mc_limit_bucket[] {

  if (op === 'init') {
    if (!subject.license) throw new Error('license subject required')
    return [
      { kind: 'init-ip',      subject: subject.ip,      max: 30, window_s: 60 },
      { kind: 'init-license', subject: subject.license, max: 10, window_s: 60 },
    ]
  }
  if (op === 'start') {
    if (!subject.session_id) throw new Error('session subject required')
    return [
      { kind: 'start-ip',  subject: subject.ip,         max: 60, window_s: 60 },
      { kind: 'start-sid', subject: subject.session_id, max: 6,  window_s: 60 },
    ]
  }
  if (op.startsWith('update_')) {
    if (!subject.session_id || !subject.device_id) throw new Error('update subjects required')
    return [
      { kind: 'update-sid', subject: subject.session_id, max: 120, window_s: 60 },
      { kind: 'update-device', subject: subject.device_id, max: 600, window_s: 600 },
      { kind: 'update-ip', subject: subject.ip, max: 6000, window_s: 60 },
    ]
  }
  if (!subject.session_id || !subject.device_id) throw new Error('refresh subjects required')
  return [
    { kind: 'refresh-sid',    subject: subject.session_id, max: 6,    window_s: 30  },
    { kind: 'refresh-device', subject: subject.device_id,  max: 120,  window_s: 600 },
    { kind: 'refresh-ip',     subject: subject.ip,         max: 6000, window_s: 60  },
  ]

}
