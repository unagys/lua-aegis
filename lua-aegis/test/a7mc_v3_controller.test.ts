import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { createRequire } from 'node:module'
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { NextRequest, type NextResponse } from 'next/server'
import * as protocol from '@core/crypto/a7mc_protocol'
import * as sealing from '@core/crypto/a7mc_seal'
import * as wrapping from '@core/crypto/a7mc_wrap'
import { ak1_decrypt, ak1_encrypt } from '@core/crypto/ak1'
import type { a7mc_frame, a7mc_op } from '@/models'
import type { a7mc_device_row, a7mc_v3_release_row, a7mc_v3_session_row } from '@/models/db'
import type { a7mc_entitlement } from '@core/database/dal/a7mc'
import type * as v3_dal from '@core/database/dal/a7mc_v3'
import * as update_lease from '@core/crypto/a7mc_update_lease'

const __require = createRequire(import.meta.url)
const __script = '11111111-1111-4111-8111-111111111111'
const __auth = '44444444-4444-4444-8444-444444444444'
const __client = '55555555-5555-4555-8555-555555555555'
const __project = '66666666-6666-4666-8666-666666666666'
const __user = '77777777-7777-4777-8777-777777777777'
const __license = 'FixtureLicenseForTestsOnly000001'
const __seed = Buffer.from(Array.from({ length: 32 }, (_, index) => index))
const __private = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), __seed]), format: 'der', type: 'pkcs8' })
const __public = createPublicKey(__private)
const __keys = { root_kek: Buffer.alloc(32, 9), signing_private: __private,
  signing_spki: __public.export({ type: 'spki', format: 'der' }), signing_kid: protocol.a7mc_server_kid(__public) }
const __sign = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const __wrap = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const __sign_spki = __sign.publicKey.export({ type: 'spki', format: 'der' })
const __wrap_spki = __wrap.publicKey.export({ type: 'spki', format: 'der' })
const __binding = Buffer.alloc(32, 4)
const __hwid = Buffer.alloc(32, 5)
const __order = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551')
const __fixtures: Record<string, unknown>[] = []
const __real_seal = sealing.a7mc_seal
const __real_open = sealing.a7mc_open
const __real_wrap = wrapping.a7mc_wrap_material
const __real_session_wrap = wrapping.a7mc_wrap_session

function bytea(value: Buffer): string {

  return `\\x${value.toString('hex')}`

}

function bytes(value: string): Buffer {

  return Buffer.from(value.slice(2), 'hex')

}

function install_mock(path: string, exports: object): void {

  const __id = __require.resolve(path)
  __require.cache[__id] = { id: __id, filename: __id, loaded: true, exports } as NodeModule

}

function make_state(purpose: 'runtime' | 'bootstrapper' = 'runtime') {

  const __entitlement = { source: 'users', unused: null,
    script: { id: __script, project_id: __project, status: 'active' }, project: { id: __project },
    user: { id: __user, project_id: __project, script_id: __script, key_expire: Math.floor(Date.now() / 1000) + 3600,
      status: 'active', frozen_at: null, discord_id: '123456789012345678', discord_username: 'fixture.user',
      discord_avatar: 'https://cdn.discordapp.com/avatars/123456789012345678/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png',
      created_at: '2026-01-02T03:04:05.000Z' },
  } as a7mc_entitlement
  const __dek = __real_seal(__keys.root_kek, Buffer.alloc(32, 8), `a7mc:release:${__auth}:dek`)
  const __release = {
    auth_release: { id: __auth, script_id: __script, purpose, build_id: 'auth-build', binding_hash: bytea(__binding),
      core_release_id: purpose === 'runtime' ? __auth : null, min_client_version: '1.2.3-beta.1', status: 'active', revoked_at: null, created_at: '' },
    client_release: { id: __client, script_id: __script, auth_release_id: __auth, build_id: 'client-build',
      client_version: '1.2.3-beta.2+fixture.01', source_commit: '1'.repeat(40), status: 'active', revoked_at: null, created_at: '' },
    core_release: purpose === 'runtime' ? { id: __auth, script_id: __script, build_id: 'auth-build', cipher_hash: bytea(__binding),
      plain_hash: bytea(Buffer.alloc(32, 6)), core_nonce: bytea(Buffer.alloc(12, 7)), core_tag: bytea(Buffer.alloc(16, 7)),
      sealed_dek: bytea(__dek.ciphertext), sealed_dek_iv: bytea(__dek.iv), sealed_dek_tag: bytea(__dek.tag),
      min_client_version: '1.2.3-beta.1', status: 'active', revoked_at: null } : null,
  } as a7mc_v3_release_row
  return { entitlement: __entitlement, release: __release, sessions: new Map<string, a7mc_v3_session_row>(),
    devices: [] as Array<a7mc_device_row & { hwid_hash: string }>, nonces: new Map<string, string>(),
    db_unavailable: false, registry_enabled: true, receipt_eligible: true, wrap_throws: false,
    activation_decision: 'allow', refresh_decision: 'allow', transition_receipt: null as Buffer | null,
    delivery_calls: 0, delivery_decision:'allow', delivery_receipts:new Map<string,Buffer>(), delivery_actions:[] as Record<string,unknown>[],
    delivery_deployments:[] as Array<Record<string,unknown>>, download_claimed:false,
    init_calls: 0, activate_calls: 0, refresh_calls: 0, captured_secrets: [] as Buffer[] }

}

let __state = make_state()

function save_receipt(row: a7mc_v3_session_row, op: 'init' | 'start' | 'refresh', hash: Buffer, wire: Buffer, expires_at: string): void {

  Object.assign(row, { receipt_op: op, receipt_request_hash: bytea(hash), receipt_response_bytes: bytea(wire),
    receipt_http_status: 200, receipt_expires_at: expires_at })

}

install_mock('@core/auth/a7mc_config', { a7mc_get_config: () => ({ scripts: new Set([__script]) }) })
install_mock('@core/auth/a7mc_keys', { a7mc_get_keys: async () => __keys })
install_mock('@core/security/requestGuard', { get_client_ip: () => '127.0.0.1' })
install_mock('@core/database/dal/a7mc', {
  a7mc_decode_bytea: bytes,
  a7mc_entitlement_by_license: async (script_id: string, license: string) => {
    if (__state.db_unavailable) throw new Error('fixture database unavailable')
    return script_id === __script && license === __license ? __state.entitlement : null
  },
  a7mc_session_by_id: async (id: string) => __state.sessions.get(id) ?? null,
  a7mc_devices_live: async () => {
    if (__state.db_unavailable) throw new Error('fixture database unavailable')
    return __state.devices
  },
  a7mc_device_generation: async () => 1,
})
install_mock('@core/database/dal/a7mc_v3', {
  a7mc_v3_session_by_id: async (id:string) => __state.sessions.get(id) ?? null,
  a7mc_v3_release_active: async (script: string, build: string, binding: Buffer, purpose: string, client: string, client_build: string) => {
    if (__state.db_unavailable) throw new Error('fixture database unavailable')
    return __state.registry_enabled && script === __script && build === 'auth-build' && binding.equals(__binding)
      && purpose === __state.release.auth_release.purpose && client === __client && client_build === 'client-build' ? __state.release : null
  },
  a7mc_v3_session_by_receipt: async (op: string, hash: Buffer) => __state.receipt_eligible
    ? [...__state.sessions.values()].find(row => row.receipt_op === op && row.receipt_request_hash === bytea(hash)) ?? null : null,
  a7mc_v3_init_session: async (input: v3_dal.a7mc_v3_init_input) => {
    __state.init_calls++
    if (__state.transition_receipt) return { decision: 'receipt', receipt_response_bytes: bytea(__state.transition_receipt), receipt_http_status: 200 }
    const __row = { ...Object.fromEntries(Object.entries(input).map(([key, value]) => [key, Buffer.isBuffer(value) ? bytea(value) : value])),
      id: input.session_id, release_id: input.purpose === 'runtime' ? input.auth_release_id : null, auth_body_version: 3,
      device_id: null, sealed_session_secret: null, sealed_session_iv: null, sealed_session_tag: null,
      build_id: input.auth_build_id, cipher_hash: bytea(input.binding_hash), generation: 0, last_sequence: 0, last_lease_hash: null,
      state: 'initialized', lease_expires_at: input.expires_at, created_at: '', activated_at: null, revoked_at: null,
    } as a7mc_v3_session_row
    save_receipt(__row, 'init', input.receipt_request_hash, input.receipt_response, input.receipt_expires_at)
    __state.sessions.set(__row.id, __row)
    return { decision: 'allow', generation: null }
  },
  a7mc_v3_activate_session: async (input: v3_dal.a7mc_v3_activate_input) => {
    __state.activate_calls++
    if (__state.activation_decision !== 'allow') return { decision: __state.activation_decision }
    const __row = __state.sessions.get(input.session_id)!
    Object.assign(__row, { state: 'active', device_id: input.device_id, generation: Number(input.generation), last_sequence: 1,
      sealed_session_secret: bytea(input.sealed_session_secret), sealed_session_iv: bytea(input.sealed_session_iv),
      sealed_session_tag: bytea(input.sealed_session_tag), last_lease_hash: bytea(input.lease_hash), lease_expires_at: input.lease_expires_at })
    save_receipt(__row, 'start', input.request_hash, input.response_bytes, input.receipt_expires_at)
    __state.devices = [{ id: input.device_id, user_id: __user, project_id: __project, script_id: __script,
      sign_spki: bytea(input.sign_spki), wrap_spki: bytea(input.wrap_spki), sign_thumbprint: bytea(input.sign_thumbprint),
      wrap_thumbprint: bytea(input.wrap_thumbprint), hwid_hash: bytea(input.hwid_hash), generation: Number(input.generation),
      attestation_state: 'claimed', revoked_at: null, created_at: '', updated_at: '' }]
    return { decision: 'allow', device_id: input.device_id, generation: input.generation }
  },
  a7mc_v3_refresh_session: async (input: v3_dal.a7mc_v3_refresh_input) => {
    __state.refresh_calls++
    if (__state.refresh_decision !== 'allow') return { decision: __state.refresh_decision }
    const __row = __state.sessions.get(input.session_id)!
    Object.assign(__row, { last_sequence: Number(input.sequence), last_lease_hash: bytea(input.lease_hash), lease_expires_at: input.lease_expires_at })
    save_receipt(__row, 'refresh', input.request_hash, input.response_bytes, input.receipt_expires_at)
    return { decision: 'allow', generation: input.generation }
  },
})
install_mock('@core/database/dal/a7mc_update_delivery', {
  a7mc_delivery_lease: async()=>({expires_at:new Date(Date.now()+50000).toISOString()}),
  a7mc_delivery_rpc: async(name:string,input:Record<string,unknown>)=>{
    __state.delivery_calls++
    if(__state.delivery_decision!=='allow')return {decision:__state.delivery_decision}
    if(name==='a7mc_update_candidates')return {decision:'allow',deployments:__state.delivery_deployments}
    if(name==='a7mc_update_delivery_receipt') {
      const receipt=__state.delivery_receipts.get((input.hash as Buffer).toString('hex'))
      return receipt?{decision:'receipt',response_bytes:bytea(receipt)}:{decision:'missing'}
    }
    const row=__state.sessions.get(String(input.session_id))!
    if(name==='a7mc_update_download_claim') {
      if(__state.download_claimed||String(row.last_sequence)!==input.sequence)return {decision:'auth_denied'}
      __state.download_claimed=true
      return {decision:'allow',artifact:{id:input.artifact_id,release_id:__client,kind:'app_exe',size:'8',sha256:bytea(Buffer.alloc(32)),final_key:'fixture'}}
    }
    if(String(row.last_sequence+1)!==input.sequence||!bytes(row.last_lease_hash!).equals(input.prior_hash as Buffer))return {decision:'sequence_conflict'}
    row.last_sequence=Number(input.sequence);row.last_lease_hash=bytea(input.lease_hash as Buffer)
    row.lease_expires_at=String(input.expires_at)
    __state.delivery_receipts.set((input.hash as Buffer).toString('hex'),input.response as Buffer)
    __state.delivery_actions.push(input.action as Record<string,unknown>)
    return {decision:'allow'}
  },
})
install_mock('@core/auth/a7mc_update_config',{
  a7mc_get_delivery_storage:()=>({download:async(_input:unknown,offset:bigint)=>({
    body:new ReadableStream({start(controller){controller.enqueue(Buffer.from('12345678').subarray(Number(offset)));controller.close()}}),
    length:8n-offset,status:offset>0n?206:200,content_range:offset>0n?`bytes ${offset}-7/8`:null,
  })}),
})
install_mock('@core/security/a7mc_redis', {
  a7mc_limit_buckets: () => [], a7mc_limit: async () => ({ ok: true }), a7mc_store_receipt: async () => {},
  a7mc_replay_begin: async (op: string, nonce: string, hash: Buffer) => {
    const __key = `${op}:${nonce}`
    const __old = __state.nonces.get(__key)
    if (__old) return { kind: __old === bytea(hash) ? 'retry' : 'replay' }
    __state.nonces.set(__key, bytea(hash))
    return { kind: 'new' }
  },
})
install_mock('@core/crypto/a7mc_seal', {
  a7mc_seal: (...args: Parameters<typeof sealing.a7mc_seal>) => { __state.captured_secrets.push(args[1]); return __real_seal(...args) },
  a7mc_open: (...args: Parameters<typeof sealing.a7mc_open>) => {
    const __value = __real_open(...args)
    __state.captured_secrets.push(__value)
    return __value
  },
})
install_mock('@core/crypto/a7mc_wrap', {
  a7mc_wrap_material: (input: Parameters<typeof wrapping.a7mc_wrap_material>[0]) => {
    __state.captured_secrets.push(input.ephemeral_private, input.session_secret, input.release_dek)
    if (__state.wrap_throws) throw new Error('fixture wrap failure')
    return __real_wrap(input)
  },
  a7mc_wrap_session: (input: Parameters<typeof wrapping.a7mc_wrap_session>[0]) => {
    __state.captured_secrets.push(input.ephemeral_private, input.session_secret)
    if (__state.wrap_throws) throw new Error('fixture wrap failure')
    return __real_session_wrap(input)
  },
})
const __controller: typeof import('@/controller/v9/v9.a7mc.controller') = __require('@/controller/v9/v9.a7mc.controller')
beforeEach(() => { __state = make_state(); process.env.A7MC_UPDATE_DELIVERY_ENABLED='1' })

function request(op: a7mc_op, body: unknown[], session = '', ikm: Buffer = Buffer.from(__license), sequence = '0', valid_proof = true) {

  const __path = op.startsWith('update_') ? `/api/v9/update/${op.slice(7)}` : op === 'init' ? '/api/v9/auth/init' : op === 'start' ? `/api/v9/auth/start/${session}` : '/api/v9/heartbeat'
  const __frame: a7mc_frame = [1, op, 'c2s', String(Math.floor(Date.now() / 1000)), randomBytes(32).toString('base64url'),
    sequence, session, '', protocol.a7mc_encode_body(body), Buffer.alloc(32).toString('base64url'), '', '',
    op === 'init' ? '' : Buffer.alloc(64).toString('base64url')]
  const __input = { host: 'ext.luaegis.net' as const, method: 'POST' as const, path: __path, frame: __frame }
  const __transcript = protocol.a7mc_transcript(__input)
  __frame[9] = protocol.a7mc_mac(protocol.a7mc_derive_key(ikm, op, 'c2s'), __transcript).toString('base64url')
  if (op !== 'init' && valid_proof) {
    const __signature = sign('sha256', __transcript, { key: __sign.privateKey, dsaEncoding: 'ieee-p1363' })
    const __s = BigInt(`0x${__signature.subarray(32).toString('hex')}`)
    if (__s > __order / 2n) Buffer.from((__order - __s).toString(16).padStart(64, '0'), 'hex').copy(__signature, 32)
    __frame[12] = __signature.toString('base64url')
  }
  const __outer_key = op === 'init' ? __license : ikm.toString('base64url')
  const __wire = ak1_encrypt(protocol.a7mc_serialize_frame(__frame).toString(), __outer_key)
  return { op, path: __path, frame: __frame, wire: __wire, ikm, outer_key: __outer_key, hash: protocol.a7mc_request_hash(__input),
    next: () => new NextRequest(`https://ext.luaegis.net${__path}`, { method: 'POST', body: __wire,
      headers: { host:'ext.luaegis.net','x-a7mc-protocol':'a7mc-desktop/1','content-type':'text/plain; charset=utf-8',
        accept:op==='update_download'?'application/octet-stream':'text/plain',
        ...(op === 'init' ? { authorization: `A7MC1 ${__license}` } : { 'x-a7mc-session': session }) } }) }

}

async function response(response: NextResponse, req: ReturnType<typeof request>) {

  const __wire = await response.text()
  const __plain = ak1_decrypt(__wire, req.outer_key)
  assert.ok(__plain, `expected encrypted response, HTTP ${response.status}`)
  const __frame = protocol.a7mc_parse_frame(__plain)
  const __transcript = protocol.a7mc_transcript({ host: 'ext.luaegis.net', method: 'POST', path: req.path, frame: __frame })
  assert.equal(__frame[7], req.hash.toString('base64url'))
  assert.ok(verify(null, __transcript, __public, Buffer.from(__frame[11], 'base64url')))
  assert.ok(protocol.a7mc_verify_mac(protocol.a7mc_derive_key(req.ikm, req.op, 's2c'), __transcript, Buffer.from(__frame[9], 'base64url')))
  assert.equal(response.headers.get('cache-control'), 'no-store')
  return { status: response.status, wire: __wire, frame: __frame, body: protocol.a7mc_parse_body(__frame[8]) as unknown[] }

}

function init_body(): unknown[] {

  return [3, 'a7mc-desktop', '1', __script, __state.release.client_release.client_version, 'auth-build', __binding.toString('base64url'),
    'tpm-ek-sha256-v1', __hwid.toString('base64url'), 'ecdsa-p256-sha256', __sign_spki.toString('base64'),
    'ecdh-p256', __wrap_spki.toString('base64'), 'claimed', __state.release.auth_release.purpose, __client, 'client-build']

}

async function initialized() {

  const __req = request('init', init_body())
  const __res = await response(await __controller.handle_a7mc_init(__req.next()), __req)
  assert.equal(__res.status, 200)
  assert.equal(__res.body.length, 14)
  const __session = String(__res.body[1])
  const __pre = Buffer.from(String(__res.body[3]), 'base64url')
  const __start_body = [3, __res.body[2], 'tpm-ek-sha256-v1', __hwid.toString('base64url'), __sign_spki.toString('base64'),
    __wrap_spki.toString('base64'), __state.release.client_release.client_version, 'auth-build', __binding.toString('base64url'),
    __state.release.auth_release.purpose, __client, 'client-build']
  return { req: __req, res: __res, session: __session, pre: __pre, start_body: __start_body }

}

async function activated() {

  const __init = await initialized()
  const __req = request('start', __init.start_body, __init.session, __init.pre, '1')
  const __res = await response(await __controller.handle_a7mc_start(__req.next(), __init.session), __req)
  assert.equal(__res.status, 200)
  const __row = __state.sessions.get(__init.session)!
  const __secret = __real_open(__keys.root_kek, { ciphertext: bytes(__row.sealed_session_secret!), iv: bytes(__row.sealed_session_iv!),
    tag: bytes(__row.sealed_session_tag!) }, `a7mc:session:${__row.id}:session`)
  return { ...__init, start_req: __req, start_res: __res, secret: __secret }

}

function refresh_request(active: Awaited<ReturnType<typeof activated>>, proof = true) {

  const __row = __state.sessions.get(active.session)!
  return request('refresh', [1, __row.device_id, String(__row.generation), bytes(__row.last_lease_hash!).toString('base64url'),
    __row.client_version, __row.build_id], active.session, active.secret, String(__row.last_sequence + 1), proof)

}

function assert_zeroized(): void {

  assert.ok(__state.captured_secrets.length > 0)
  for (const __secret of __state.captured_secrets) assert.ok(__secret.every(value => value === 0), 'retained secret material')

}

function capture(name: string, req: ReturnType<typeof request>, res: Awaited<ReturnType<typeof response>>): void {

  if (process.env.A7MC_WRITE_PROFILE_FIXTURES !== '1') return
  __fixtures.push({ name, op: req.op, path: req.path, http_status: res.status, now_s: res.frame[3], session_id: res.frame[6],
    sequence: res.frame[5], request_hash_hex: req.hash.toString('hex'), ikm_hex: req.ikm.toString('hex'), outer_key: req.outer_key,
    wire: res.wire, frame: res.frame, body: res.body })
  writeFileSync(new URL('./fixtures/a7mc_profile_responses.json', import.meta.url), `${JSON.stringify({ fixture_only: true,
    protocol: 'a7mc-desktop/3', encoding: 'AK1 over canonical compact UTF-8 JSON',
    signing: { test_seed_hex: __seed.toString('hex'), public_spki_der_hex: __keys.signing_spki.toString('hex'), kid: __keys.signing_kid }, vectors: __fixtures,
  }, null, 2)}\n`)

}

for (const __purpose of ['runtime', 'bootstrapper'] as const) {
  test(`HTTP ${__purpose} init/start/two refreshes bind signed profile and lease identities`, async () => {

    __state = make_state(__purpose)
    const __active = await activated()
    const __start = __active.start_res.body
    assert.equal(__start[0], __purpose === 'runtime' ? 3 : 4)
    assert.equal(__start.length, 17)
    assert.equal(Buffer.from(String(__start[9]), 'base64url').length, __purpose === 'runtime' ? 84 : 52)
    if (__purpose === 'bootstrapper') assert.equal(__start[4], 'bootstrapper')
    const __lease = JSON.parse(Buffer.from(String(__start[11]), 'base64url').toString())
    assert.equal(__lease[0], 2)
    assert.deepEqual(__lease.slice(14), [__purpose, __client, 'client-build'])
    assert.equal(__lease[5], __auth)
    assert.equal(__lease[8], __purpose === 'runtime' ? Buffer.alloc(32, 6).toString('base64url') : '')
    assert.deepEqual(__start[16], [1, '123456789012345678', 'fixture.user', '', __state.entitlement.user!.discord_avatar,
      String(__state.entitlement.user!.key_expire), '1767323045'])
    capture(`${__purpose}_start`, __active.start_req, __active.start_res)
    for (let __i = 0; __i < 2; __i++) {
      const __req = refresh_request(__active)
      const __res = await response(await __controller.handle_a7mc_refresh(__req.next()), __req)
      assert.equal(__res.status, 200)
      assert.equal(__res.body[0], 2)
      assert.equal(__res.body.length, 9)
      assert.deepEqual(__res.body[8], __start[16])
      assert.equal(JSON.parse(Buffer.from(String(__res.body[3]), 'base64url').toString())[13], String(__i + 2))
      if (__i === 0) capture(`${__purpose}_refresh`, __req, __res)
    }
    assert.deepEqual([__state.init_calls, __state.activate_calls, __state.refresh_calls], [1, 1, 2])
    assert_zeroized()

  })
}

test('lost-response retries return identical bytes without minting another lease', async () => {

  const __init = await initialized()
  assert.equal((await response(await __controller.handle_a7mc_init(__init.req.next()), __init.req)).wire, __init.res.wire)
  const __req = request('start', __init.start_body, __init.session, __init.pre, '1')
  const __first = await response(await __controller.handle_a7mc_start(__req.next(), __init.session), __req)
  assert.equal((await response(await __controller.handle_a7mc_start(__req.next(), __init.session), __req)).wire, __first.wire)
  const __row = __state.sessions.get(__init.session)!
  const __secret = __real_open(__keys.root_kek, { ciphertext: bytes(__row.sealed_session_secret!), iv: bytes(__row.sealed_session_iv!),
    tag: bytes(__row.sealed_session_tag!) }, `a7mc:session:${__row.id}:session`)
  const __refresh = request('refresh', [1, __row.device_id, String(__row.generation), bytes(__row.last_lease_hash!).toString('base64url'),
    __row.client_version, __row.build_id], __row.id, __secret, '2')
  const __fresh = await response(await __controller.handle_a7mc_refresh(__refresh.next()), __refresh)
  assert.equal((await response(await __controller.handle_a7mc_refresh(__refresh.next()), __refresh)).wire, __fresh.wire)
  assert.deepEqual([__state.init_calls, __state.activate_calls, __state.refresh_calls], [1, 1, 1])
  assert_zeroized()

})

test('concurrent init returns the committed receipt instead of the losing response', async () => {

  const __first = await initialized()
  __state.transition_receipt = Buffer.from(__first.res.wire)
  const __req = request('init', init_body())
  assert.equal(await (await __controller.handle_a7mc_init(__req.next())).text(), __first.res.wire)
  assert_zeroized()

})

test('unregistered client identities and claimed newer versions cannot pass init', async () => {

  for (const [__index, __value] of [[15, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'], [16, 'unknown-build'], [4, '99.0.0']] as const) {
    const __body = init_body()
    __body[__index] = __value
    const __req = request('init', __body)
    const __res = await response(await __controller.handle_a7mc_init(__req.next()), __req)
    assert.notEqual(__res.status, 200)
    assert.ok(['RELEASE_REVOKED', 'AUTH_DENIED'].includes(String(__res.body[1])))
  }
  assert.equal(__state.init_calls, 0)

})

test('start rejects changed challenge, hardware, purpose and client identity', async () => {

  const __init = await initialized()
  for (const [__index, __value] of [[1, Buffer.alloc(32, 7).toString('base64url')], [3, Buffer.alloc(32, 7).toString('base64url')],
    [9, 'bootstrapper'], [10, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'], [11, 'other-build']] as const) {
    const __body = [...__init.start_body]
    __body[__index] = __value
    const __req = request('start', __body, __init.session, __init.pre, '1')
    assert.equal((await response(await __controller.handle_a7mc_start(__req.next(), __init.session), __req)).body[1], 'AUTH_DENIED')
  }
  assert.equal(__state.activate_calls, 0)
  assert_zeroized()

})

for (const __op of ['start', 'refresh'] as const) {
  test(`${__op} checks device proof before any receipt`, async () => {

    const __active = await activated()
    const __req = __op === 'start' ? request('start', __active.start_body, __active.session, __active.pre, '1', false) : refresh_request(__active, false)
    const __res = await response(__op === 'start' ? await __controller.handle_a7mc_start(__req.next(), __active.session)
      : await __controller.handle_a7mc_refresh(__req.next()), __req)
    assert.equal(__res.body[1], 'AUTH_DENIED')
    assert.deepEqual([__state.activate_calls, __state.refresh_calls], [1, 0])
    assert_zeroized()

  })
}

for (const __change of ['banned', 'frozen', 'expired', 'release', 'device', 'session'] as const) {
  test(`a ${__change} change cannot replay a start receipt`, async () => {

    const __active = await activated()
    if (__change === 'banned') __state.entitlement.user!.status = 'banned'
    if (__change === 'frozen') __state.entitlement.user!.frozen_at = 1
    if (__change === 'expired') __state.entitlement.user!.key_expire = Math.floor(Date.now() / 1000) - 1
    if (__change === 'release') __state.registry_enabled = false
    if (__change === 'device') __state.devices = []
    if (__change === 'session') __state.sessions.get(__active.session)!.state = 'revoked'
    const __res = await response(await __controller.handle_a7mc_start(__active.start_req.next(), __active.session), __active.start_req)
    assert.notEqual(__res.status, 200)
    assert.notEqual(__res.wire, __active.start_res.wire)
    assert.equal(__state.activate_calls, 1)
    assert_zeroized()

  })
}

test('current database eligibility vetoes a cached receipt', async () => {

  const __active = await activated()
  __state.receipt_eligible = false
  const __res = await response(await __controller.handle_a7mc_start(__active.start_req.next(), __active.session), __active.start_req)
  assert.equal(__res.body[1], 'AUTH_UNAVAILABLE')
  assert.notEqual(__res.wire, __active.start_res.wire)

})

test('transient database errors return unavailable without claiming permanent revocation', async () => {

  const __active = await activated()
  __state.db_unavailable = true
  const __req = refresh_request(__active)
  const __res = await response(await __controller.handle_a7mc_refresh(__req.next()), __req)
  assert.equal(__res.body[1], 'AUTH_UNAVAILABLE')
  assert.equal(__state.refresh_calls, 0)
  assert_zeroized()

})

test('leases stop at license expiry and profile keeps the real expiry', async () => {

  __state.entitlement.user!.key_expire = Math.floor(Date.now() / 1000) + 45
  const __active = await activated()
  const __lease = JSON.parse(Buffer.from(String(__active.start_res.body[11]), 'base64url').toString())
  assert.equal(__lease[12], String(__state.entitlement.user!.key_expire))
  assert.equal((__active.start_res.body[16] as unknown[])[5], __lease[12])
  assert.ok(Number(__lease[12]) - Number(__lease[10]) <= 45)

})

test('wrap failures clear license, stage secret, session secret, release key and scalar', async () => {

  const __init = await initialized()
  __state.wrap_throws = true
  const __req = request('start', __init.start_body, __init.session, __init.pre, '1')
  const __res = await response(await __controller.handle_a7mc_start(__req.next(), __init.session), __req)
  assert.equal(__res.body[1], 'AUTH_UNAVAILABLE')
  assert.equal(__state.activate_calls, 0)
  assert_zeroized()

})

test('transaction denials override prepared success payloads', async () => {

  const __init = await initialized()
  __state.activation_decision = 'entitlement_banned'
  const __req = request('start', __init.start_body, __init.session, __init.pre, '1')
  assert.equal((await response(await __controller.handle_a7mc_start(__req.next(), __init.session), __req)).body[1], 'ENTITLEMENT_BANNED')
  assert_zeroized()
  __state = make_state()
  const __active = await activated()
  __state.refresh_decision = 'release_revoked'
  const __refresh = refresh_request(__active)
  assert.equal((await response(await __controller.handle_a7mc_refresh(__refresh.next()), __refresh)).body[1], 'RELEASE_REVOKED')
  assert_zeroized()

})

test('checked-in profile fixtures verify outer signature, MAC and exact JSON body', () => {

  if (process.env.A7MC_WRITE_PROFILE_FIXTURES === '1') return
  const __fixture = JSON.parse(readFileSync(new URL('./fixtures/a7mc_profile_responses.json', import.meta.url), 'utf8'))
  assert.equal(__fixture.fixture_only, true)
  assert.equal(__fixture.vectors.length, 4)
  for (const __vector of __fixture.vectors) {
    const __frame = protocol.a7mc_parse_frame(ak1_decrypt(__vector.wire, __vector.outer_key)!)
    assert.deepEqual(__frame, __vector.frame)
    assert.deepEqual(protocol.a7mc_parse_body(__frame[8]), __vector.body)
    const __transcript = protocol.a7mc_transcript({ host: 'ext.luaegis.net', method: 'POST', path: __vector.path, frame: __frame })
    assert.ok(verify(null, __transcript, __public, Buffer.from(__frame[11], 'base64url')))
    assert.ok(protocol.a7mc_verify_mac(protocol.a7mc_derive_key(Buffer.from(__vector.ikm_hex, 'hex'), __vector.op, 's2c'),
      __transcript, Buffer.from(__frame[9], 'base64url')))
  }

})

function update_request(active:Awaited<ReturnType<typeof activated>>,op:'update_resolve'|'update_ticket'|'update_telemetry',proof=true) {

  const row=__state.sessions.get(active.session)!,prior=bytes(row.last_lease_hash!).toString('base64url')
  const body=op==='update_resolve'?[2,'stable','windows','x86_64','1.2.3',['','0','0','','',''],['','0','0','','',''],prior]
    :op==='update_ticket'?[1,__auth,'aaaaaaaa-aaaa-5aaa-8aaa-aaaaaaaaaaaa','0',prior]
    :[1,__auth,__client,'verify_ok',__auth,__client,'','123','45',prior]
  return request(op,body,active.session,active.secret,String(row.last_sequence+1),proof)

}

test('update control responses keep signed auth leases and byte-identical lost-response retries',async()=>{

  const active=await activated()
  for(const op of ['update_resolve','update_ticket','update_telemetry'] as const) {
    const req=update_request(active,op)
    const res=await response(await __controller.handle_a7mc_update(req.next(),op),req)
    assert.equal(res.status,200);assert.equal(res.body[0],1)
    assert.equal(res.body.length,op==='update_resolve'?9:op==='update_ticket'?10:8)
    assert.equal(JSON.parse(Buffer.from(String(res.body[3]),'base64url').toString())[13],req.frame[5])
    const retry=await response(await __controller.handle_a7mc_update(req.next(),op),req)
    assert.equal(retry.wire,res.wire)
  }
  assert.equal(__state.delivery_actions.length,3)
  assert_zeroized()

})

test('resolve signs the typed update lease and binds its deployment manifest',async()=>{

  const active=await activated()
  __state.delivery_deployments=[{id:__auth,release_id:__client,purpose:'app',sequence:'7',min_bootstrap_semver:'1.0.0',
    manifest_hash:bytea(Buffer.alloc(32,3)),manifest_raw:bytea(Buffer.from('[1,"fixture"]')),manifest_kid:__keys.signing_kid,
    delegation_raw:bytea(Buffer.from('[1,"fixture"]')),delegation_root_kid:__keys.signing_kid,
    delegation_root_sig:bytea(Buffer.alloc(64)),manifest_sig:bytea(Buffer.alloc(64))}]
  const req=update_request(active,'update_resolve')
  const res=await response(await __controller.handle_a7mc_update(req.next(),'update_resolve'),req)
  assert.equal(res.status,200);assert.equal(res.body[1],'app_update');assert.equal(res.body.length,18)
  const lease=JSON.parse(Buffer.from(String(res.body[8]),'base64url').toString())
  assert.equal(lease.length,18);assert.equal(lease[6],__auth);assert.equal(lease[8],__client)
  const input={lease_id:lease[2],session_id:lease[3],device_id:lease[4],generation:BigInt(lease[5]),deployment_id:lease[6],deployment_sequence:BigInt(lease[7]),
    release_id:lease[8],manifest_hash:Buffer.from(lease[9],'base64url'),purpose:'app' as const,issued_at:BigInt(lease[14]),not_before:BigInt(lease[15]),expires_at:BigInt(lease[16]),max_tickets:BigInt(lease[17])}
  assert.equal(verify(null,update_lease.a7mc_update_lease_transcript(input),__public,Buffer.from(String(res.body[10]),'base64url')),true)
  assert.equal(verify(null,Buffer.from(String(res.body[8]),'base64url'),__public,Buffer.from(String(res.body[10]),'base64url')),false)

})

test('binary resume uses current sequence, exact range headers, and never consumes the control sequence',async()=>{

  const active=await activated(),control=update_request(active,'update_ticket')
  await response(await __controller.handle_a7mc_update(control.next(),'update_ticket'),control)
  const req=request('update_download',[1,Buffer.alloc(32,1).toString('base64url'),'aaaaaaaa-aaaa-5aaa-8aaa-aaaaaaaaaaaa','2'],active.session,active.secret,'2')
  const res=await __controller.handle_a7mc_update(req.next(),'update_download')
  assert.equal(res.status,206);assert.equal(res.headers.get('content-type'),'application/octet-stream')
  assert.equal(res.headers.get('content-length'),'6');assert.equal(res.headers.get('content-range'),'bytes 2-7/8')
  assert.equal(await res.text(),'345678');assert.equal(__state.sessions.get(active.session)!.last_sequence,2)
  const replay=await response(await __controller.handle_a7mc_update(req.next(),'update_download'),req)
  assert.notEqual(replay.status,200)
  assert_zeroized()

})

test('update proof failure and transaction revocation cannot advance the session',async()=>{

  const active=await activated(),bad=update_request(active,'update_resolve',false)
  const rejected=await response(await __controller.handle_a7mc_update(bad.next(),'update_resolve'),bad)
  assert.equal(rejected.status,401);assert.equal(__state.delivery_calls,0)
  __state.delivery_decision='release_revoked'
  const revoked=update_request(active,'update_resolve')
  const res=await response(await __controller.handle_a7mc_update(revoked.next(),'update_resolve'),revoked)
  assert.equal(res.body[1],'RELEASE_REVOKED');assert.equal(__state.sessions.get(active.session)!.last_sequence,1)

})
