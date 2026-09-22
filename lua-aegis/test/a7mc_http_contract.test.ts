import assert                              from 'node:assert/strict'
import test                                from 'node:test'
import {
  createPrivateKey,
  createPublicKey,
}                                          from 'node:crypto'
import { NextRequest, NextResponse }       from 'next/server'
import type { a7mc_frame }                 from '@/models'
import { ak1_decrypt, ak1_encrypt }        from '@core/crypto/ak1'
import {
  a7mc_b64url,
  a7mc_derive_key,
  a7mc_encode_body,
  a7mc_mac,
  a7mc_parse_frame,
  a7mc_request_hash,
  a7mc_server_kid,
  a7mc_server_verify,
  a7mc_serialize_frame,
  a7mc_transcript,
  a7mc_verify_mac,
}                                          from '@core/crypto/a7mc_protocol'
import {
  a7mc_open_request,
  a7mc_response_headers,
  a7mc_seal_response,
  a7mc_wire_response,
}                                          from '@core/auth/a7mc_http'

const __license   = '0123456789ABCDEF0123456789ABCDEF'
const __session   = '22222222-2222-4222-8222-222222222222'
const __other     = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const __ed_seed   = Buffer.from(Array.from({ length: 32 }, (_, index) => index))
const __ed_pkcs8  = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), __ed_seed])
const __private   = createPrivateKey({ key: __ed_pkcs8, format: 'der', type: 'pkcs8' })
const __public    = createPublicKey(__private)
const __keys      = {
  root_kek       : Buffer.alloc(32, 0x40),
  signing_private: __private,
  signing_spki   : __public.export({ format: 'der', type: 'spki' }),
  signing_kid    : a7mc_server_kid(__public),
}

test('A7MC HTTP rejects oversized streams before buffering the remaining request', async () => {

  let __cancelled = false
  const __body = new ReadableStream<Uint8Array>({
    pull(controller) { controller.enqueue(new Uint8Array(49 * 1024)) },
    cancel() { __cancelled = true },
  })
  const __request = new NextRequest('https://ext.luaegis.net/api/v9/auth/init', {
    method: 'POST', body: __body, duplex: 'half',
  } as RequestInit & { duplex: 'half' })
  await assert.rejects(a7mc_open_request(__request, __license, Buffer.from(__license), 'init', '/api/v9/auth/init', null), /frame size/)
  assert.equal(__cancelled, true)

})

function request_frame(op: 'init' | 'refresh', session_id: string): { frame: a7mc_frame; path: string; key: string; ikm: Buffer } {

  const __path = op === 'init' ? '/api/v9/auth/init' : '/api/v9/heartbeat'
  const __ikm  = op === 'init' ? Buffer.from(__license, 'utf8') : Buffer.alloc(32, 0x60)
  const __key  = op === 'init' ? __license : a7mc_b64url(__ikm)
  const __frame: a7mc_frame = [
    1,
    op,
    'c2s',
    String(Math.floor(Date.now() / 1000)),
    a7mc_b64url(Buffer.alloc(32, 0x20)),
    op === 'init' ? '0' : '2',
    session_id,
    '',
    a7mc_encode_body([1]),
    a7mc_b64url(Buffer.alloc(32)),
    '',
    '',
    op === 'init' ? '' : a7mc_b64url(Buffer.alloc(64, 0x30)),
  ]
  const __transcript = a7mc_transcript({ host: 'ext.luaegis.net', method: 'POST', path: __path, frame: __frame })
  __frame[9] = a7mc_b64url(a7mc_mac(a7mc_derive_key(__ikm, op, 'c2s'), __transcript))
  return { frame: __frame, path: __path, key: __key, ikm: __ikm }

}

function next_request(path: string, body: string): NextRequest {

  return new NextRequest(`https://ext.luaegis.net${path}`, {
    method : 'POST',
    headers: {
      'Accept'         : 'text/plain',
      'Content-Type'   : 'text/plain; charset=utf-8',
      'Host'           : 'ext.luaegis.net',
      'X-A7MC-Protocol': 'a7mc-desktop/1',
    },
    body,
  })

}

test('A7MC HTTP helper authenticates the exact AK1 request and binds its transcript hash', async () => {

  const __fixture = request_frame('init', '')
  const __outer   = ak1_encrypt(a7mc_serialize_frame(__fixture.frame).toString('utf8'), __fixture.key)
  const __opened  = await a7mc_open_request(
    next_request(__fixture.path, __outer),
    __fixture.key,
    __fixture.ikm,
    'init',
    __fixture.path,
    null,
  )
  assert.equal(__opened.frame[1], 'init')
  assert.equal(__opened.request_hash.length, 32)

})

test('A7MC heartbeat session locator mismatch remains authenticated for generic AUTH_DENIED mapping', async () => {

  const __fixture = request_frame('refresh', __session)
  const __outer   = ak1_encrypt(a7mc_serialize_frame(__fixture.frame).toString('utf8'), __fixture.key)
  const __opened = await a7mc_open_request(
    next_request(__fixture.path, __outer),
    __fixture.key,
    __fixture.ikm,
    'refresh',
    __fixture.path,
    __other,
  )
  assert.equal(__opened.session_matches, false)

})

test('A7MC signed response keeps AK1, HMAC, request hash, and Ed25519 identity in one envelope', () => {

  const __fixture = request_frame('init', '')
  const __input   = { host: 'ext.luaegis.net' as const, method: 'POST' as const, path: __fixture.path, frame: __fixture.frame }
  const __request_hash = a7mc_request_hash(__input)
  const __wire = a7mc_seal_response({
    op          : 'init',
    path        : __fixture.path,
    session_id  : __session,
    sequence    : 0n,
    request_hash: __request_hash,
    body        : [1, __session, 'fixture'],
    ikm         : __fixture.ikm,
    outer_key   : __fixture.key,
    keys        : __keys,
    timestamp   : 1787418000n,
    nonce       : Buffer.alloc(32, 0x44),
  })
  const __plain = ak1_decrypt(__wire.toString('utf8'), __fixture.key)
  assert.ok(__plain)
  const __response   = a7mc_parse_frame(__plain)
  const __transcript = a7mc_transcript({ host: 'ext.luaegis.net', method: 'POST', path: __fixture.path, frame: __response })
  assert.equal(__response[7], a7mc_b64url(__request_hash))
  assert.equal(a7mc_verify_mac(a7mc_derive_key(__fixture.ikm, 'init', 's2c'), __transcript, Buffer.from(__response[9], 'base64url')), true)
  assert.equal(a7mc_server_verify(__public, __transcript, Buffer.from(__response[11], 'base64url')), true)

})

test('A7MC response metadata overrides global cache defaults and strips browser routing headers', () => {

  const __response = new NextResponse('fixture', {
    headers: {
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods'    : 'POST',
      'Access-Control-Allow-Origin'     : '*',
      'Access-Control-Expose-Headers'   : 'X-CSRF-Token',
      'Cache-Control'                   : 'no-store, private',
      'CDN-Cache-Control'               : 'public',
      'Cloudflare-CDN-Cache-Control'    : 'public',
      'Location'                        : 'https://luaegis.net',
    },
  })

  const __stamped = a7mc_response_headers(__response)
  assert.equal(__stamped.headers.get('Cache-Control'),                'no-store')
  assert.equal(__stamped.headers.get('CDN-Cache-Control'),            'no-store')
  assert.equal(__stamped.headers.get('Cloudflare-CDN-Cache-Control'), 'no-store')
  assert.equal(__stamped.headers.get('Pragma'),                       'no-cache')
  assert.equal(__stamped.headers.get('Content-Type'),                 'text/plain; charset=utf-8')
  assert.equal(__stamped.headers.get('Access-Control-Allow-Origin'),      null)
  assert.equal(__stamped.headers.get('Access-Control-Allow-Credentials'), null)
  assert.equal(__stamped.headers.get('Access-Control-Allow-Methods'),     null)
  assert.equal(__stamped.headers.get('Access-Control-Expose-Headers'),    null)
  assert.equal(__stamped.headers.get('Location'),                         null)

  const __wire = a7mc_wire_response('wire', 401)
  assert.equal(__wire.headers.get('Cache-Control'), 'no-store')
  assert.equal(__wire.headers.get('Pragma'),        'no-cache')
  assert.equal(__wire.headers.get('Content-Type'),  'text/plain; charset=utf-8')

})
