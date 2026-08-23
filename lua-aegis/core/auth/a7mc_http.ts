import { randomBytes, timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse }     from 'next/server'
import type {
  a7mc_error_code,
  a7mc_frame,
  a7mc_op,
}                                       from '@/models'
import { ak1_decrypt, ak1_encrypt }      from '@core/crypto/ak1'
import {
  a7mc_b64url,
  a7mc_derive_key,
  a7mc_encode_body,
  a7mc_mac,
  a7mc_parse_frame,
  a7mc_request_hash,
  a7mc_serialize_frame,
  a7mc_server_sign,
  a7mc_transcript,
  a7mc_uuid_bytes,
  a7mc_verify_mac,
}                                       from '@core/crypto/a7mc_protocol'
import { a7mc_error }                    from '@core/auth/a7mc_contract'
import type { a7mc_keys }                from '@core/auth/a7mc_keys'

const __clock_skew_s = 60n

export interface a7mc_opened_request {
  frame       : a7mc_frame
  transcript  : Buffer
  request_hash: Buffer
  session_matches: boolean
}

/**
 * @description stamp the exact A7MC response metadata after global middleware has run.
 * @param {NextResponse} response protocol response
 * @returns {NextResponse} response with the locked metadata contract
 */
export function a7mc_response_headers(response: NextResponse): NextResponse {

  response.headers.set('Cache-Control',                'no-store')
  response.headers.set('CDN-Cache-Control',            'no-store')
  response.headers.set('Cloudflare-CDN-Cache-Control', 'no-store')
  response.headers.set('Pragma',                       'no-cache')
  response.headers.set('Content-Type',                 'text/plain; charset=utf-8')
  response.headers.delete('Access-Control-Allow-Origin')
  response.headers.delete('Access-Control-Allow-Credentials')
  response.headers.delete('Access-Control-Allow-Headers')
  response.headers.delete('Access-Control-Allow-Methods')
  response.headers.delete('Access-Control-Max-Age')
  response.headers.delete('Access-Control-Expose-Headers')
  response.headers.delete('Location')
  return response

}

function b64url(value: string, length: number): Buffer {

  const __decoded = Buffer.from(value, 'base64url')
  if (__decoded.length !== length || a7mc_b64url(__decoded) !== value) throw new Error('invalid base64url field')
  return __decoded

}

function session_equal(left: string, right: string): boolean {

  try {
    return timingSafeEqual(a7mc_uuid_bytes(left), a7mc_uuid_bytes(right))
  } catch {
    return false
  }

}

/**
 * @description return one exact plain-text A7MC response without browser or cache metadata.
 * @param {Buffer|string} body exact wire bytes
 * @param {number} status HTTP status
 * @returns {NextResponse} isolated response
 */
export function a7mc_wire_response(body: Buffer | string, status: number): NextResponse {

  const __body = Buffer.isBuffer(body) ? new Uint8Array(body) : body
  return a7mc_response_headers(new NextResponse(__body, { status }))

}

/**
 * @description decrypt and authenticate one canonical A7MC request frame.
 * @param {NextRequest} req exact request
 * @param {string} outer_key AK1 key string
 * @param {Buffer} ikm raw HMAC input material
 * @param {a7mc_op} op required operation
 * @param {string} path normalized path
 * @param {string|null} session_id required semantic session binding
 * @returns {Promise<a7mc_opened_request>} authenticated request
 */
export async function a7mc_open_request(
  req       : NextRequest,
  outer_key : string,
  ikm       : Buffer,
  op        : a7mc_op,
  path      : string,
  session_id: string | null,
): Promise<a7mc_opened_request> {

  const __outer = await req.text()
  if (__outer.length === 0 || Buffer.byteLength(__outer, 'utf8') > 48 * 1024) throw new Error('invalid outer frame size')
  const __plain = ak1_decrypt(__outer, outer_key)
  if (!__plain) throw new Error('AK1 decrypt failed')

  const __frame = a7mc_parse_frame(__plain)
  if (__frame[1] !== op || __frame[2] !== 'c2s') throw new Error('operation mismatch')
  const __now       = BigInt(Math.floor(Date.now() / 1000))
  const __timestamp = BigInt(__frame[3])
  if (__timestamp + __clock_skew_s < __now || __timestamp > __now + __clock_skew_s) {
    throw new Error('request timestamp outside window')
  }

  const __input = {
    host  : 'ext.luaegis.net' as const,
    method: 'POST' as const,
    path,
    frame : __frame,
  }
  const __transcript = a7mc_transcript(__input)
  const __key        = a7mc_derive_key(ikm, op, 'c2s')
  if (!a7mc_verify_mac(__key, __transcript, b64url(__frame[9], 32))) throw new Error('request MAC mismatch')
  return {
    frame       : __frame,
    transcript  : __transcript,
    request_hash: a7mc_request_hash(__input),
    session_matches: session_id === null ? __frame[6] === '' : session_equal(__frame[6], session_id),
  }

}

/**
 * @description build, sign, HMAC, and AK1-wrap one response exactly once.
 * @param {object} input locked response inputs
 * @returns {Buffer} exact outer AK1 bytes safe for database receipts
 */
export function a7mc_seal_response(input: {
  op          : a7mc_op
  path        : string
  session_id  : string
  sequence    : bigint
  request_hash: Buffer
  body        : readonly unknown[]
  ikm         : Buffer
  outer_key   : string
  keys        : a7mc_keys
  timestamp?  : bigint
  nonce?      : Buffer
}): Buffer {

  const __timestamp = input.timestamp ?? BigInt(Math.floor(Date.now() / 1000))
  const __nonce     = input.nonce ?? randomBytes(32)
  if (__nonce.length !== 32 || input.request_hash.length !== 32) throw new Error('invalid response binding')

  const __frame: a7mc_frame = [
    1,
    input.op,
    's2c',
    String(__timestamp),
    a7mc_b64url(__nonce),
    String(input.sequence),
    input.session_id,
    a7mc_b64url(input.request_hash),
    a7mc_encode_body(input.body),
    a7mc_b64url(Buffer.alloc(32)),
    input.keys.signing_kid,
    a7mc_b64url(Buffer.alloc(64)),
    '',
  ]
  const __transcript = a7mc_transcript({
    host  : 'ext.luaegis.net',
    method: 'POST',
    path  : input.path,
    frame : __frame,
  })
  __frame[9]  = a7mc_b64url(a7mc_mac(a7mc_derive_key(input.ikm, input.op, 's2c'), __transcript))
  __frame[11] = a7mc_b64url(a7mc_server_sign(input.keys.signing_private, __transcript))
  const __plain = a7mc_serialize_frame(__frame).toString('utf8')
  return Buffer.from(ak1_encrypt(__plain, input.outer_key), 'utf8')

}

/**
 * @description build one signed encrypted protocol error when a stage key is recoverable.
 * @param {object} input error response inputs
 * @returns {{ status: number; wire: Buffer }} exact status and outer bytes
 */
export function a7mc_seal_error(input: {
  code          : a7mc_error_code
  op            : a7mc_op
  path          : string
  session_id    : string
  sequence      : bigint
  request_hash  : Buffer
  ikm           : Buffer
  outer_key     : string
  keys          : a7mc_keys
  retry_after_ms?: number
}): { status: number; wire: Buffer } {

  const __error = a7mc_error(input.code, input.retry_after_ms)
  return {
    status: __error.spec.status,
    wire  : a7mc_seal_response({ ...input, body: __error.body }),
  }

}
