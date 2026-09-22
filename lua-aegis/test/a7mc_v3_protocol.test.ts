import assert            from 'node:assert/strict'
import test              from 'node:test'
import * as crypto       from 'node:crypto'
import * as protocol     from '@core/crypto/a7mc_protocol'
import type {
  a7mc_auth_purpose,
  a7mc_lease_v2_input,
}                        from '@/models'
import __fixture         from '@/test/fixtures/a7mc_lease_v2.json'

function lease_input(index = 0): a7mc_lease_v2_input {

  const __claims = __fixture.vectors[index].claims
  return {
    session_id       : __claims.session_id,
    device_id        : __claims.device_id,
    generation       : BigInt(__claims.generation),
    release_id       : __claims.auth_release_id,
    build_id         : __claims.auth_build_id,
    cipher_hash      : Buffer.from(__claims.auth_binding_hash_hex, 'hex'),
    plain_hash       : Buffer.from(__claims.plain_hash_hex, 'hex'),
    min_client_version: __claims.min_client_version,
    issued_at        : BigInt(__claims.issued_at_s),
    not_before       : BigInt(__claims.not_before_s),
    expires_at       : BigInt(__claims.expires_at_s),
    sequence         : BigInt(__claims.sequence),
    purpose          : __claims.purpose as a7mc_auth_purpose,
    client_release_id: __claims.client_release_id,
    client_build_id  : __claims.client_build_id,
  }

}

function rejects_claim(input: a7mc_lease_v2_input, expected: RegExp): void {

  assert.throws(() => protocol.a7mc_encode_lease_v2(input), expected)
  assert.throws(() => protocol.a7mc_lease_v2_transcript(input), expected)

}

for (const [__index, __vector] of __fixture.vectors.entries()) {
  test(`A7MC ${__vector.name} lease v2 matches portable signed golden bytes`, () => {

    const __input      = lease_input(__index)
    const __lease      = protocol.a7mc_encode_lease_v2(__input)
    const __transcript = protocol.a7mc_lease_v2_transcript(__input)
    const __private   = crypto.createPrivateKey({
      key: Buffer.concat([
        Buffer.from('302e020100300506032b657004220420', 'hex'),
        Buffer.from(__fixture.signing.test_seed_hex, 'hex'),
      ]),
      format: 'der',
      type  : 'pkcs8',
    })
    const __public    = crypto.createPublicKey(__private)
    const __signature = protocol.a7mc_server_sign(__private, __transcript)
    assert.equal(__fixture.fixture_only, true)
    assert.equal(__lease.toString('utf8'), __vector.lease.utf8)
    assert.equal(__lease.toString('hex'), __vector.lease.hex)
    assert.equal(__lease.toString('base64url'), __vector.lease.base64url)
    assert.equal(crypto.createHash('sha256').update(__lease).digest('hex'), __vector.lease.sha256_hex)
    assert.equal(__transcript.toString('hex'), __vector.transcript.hex)
    assert.equal(crypto.createHash('sha256').update(__transcript).digest('hex'), __vector.transcript.sha256_hex)
    assert.equal(__public.export({ format: 'der', type: 'spki' }).toString('hex'), __fixture.signing.public_spki_der_hex)
    assert.equal(protocol.a7mc_server_kid(__public), __fixture.signing.kid)
    assert.equal(__signature.toString('hex'), __vector.signature_raw64_hex)
    assert.equal(protocol.a7mc_server_verify(__public, __transcript, __signature), true)
    assert.equal(protocol.a7mc_prior_lease_hash(__lease, __fixture.signing.kid, __signature).toString('hex'), __vector.signed_lease_hash_hex)
    const __body = JSON.parse(__lease.toString('utf8'))
    assert.equal(__body.length, 17)
    assert.equal(__body[0], 2)
    assert.equal(__body[8], __vector.name === 'runtime' ? __input.plain_hash.toString('base64url') : '')
    assert.equal(__body[14], __vector.name)

  })
}

test('A7MC lease v2 rejects noncanonical identities and invalid purposes', () => {

  const __input = lease_input()
  for (const __field of ['session_id', 'device_id', 'release_id', 'client_release_id'] as const) {
    for (const __invalid of [
      'not-a-uuid', '00000000-0000-0000-0000-000000000000',
      'aaaaaaaa-aaaa-1aaa-8aaa-aaaaaaaaaaaa', 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
      'aaaaaaaa-aaaa-4aaa-7aaa-aaaaaaaaaaaa', `${__input[__field]}\n`,
    ]) rejects_claim({ ...__input, [__field]: __invalid }, /uuid/)
  }
  for (const __field of ['build_id', 'client_build_id'] as const) {
    for (const __invalid of ['', 'has space', 'x'.repeat(129), 'not/ascii', 'héllo', 'build\n']) {
      rejects_claim({ ...__input, [__field]: __invalid }, /build/)
    }
  }
  for (const __purpose of ['', 'Runtime', 'bootstrap', 'runtime\n']) {
    rejects_claim({ ...__input, purpose: __purpose as a7mc_auth_purpose }, /purpose/)
  }

})

test('A7MC lease v2 enforces purpose-specific hash shapes', () => {

  for (const __index of [0, 1]) {
    const __input = lease_input(__index)
    for (const __length of [0, 31, 33]) {
      rejects_claim({ ...__input, cipher_hash: Buffer.alloc(__length) }, /binding hash/)
    }
    for (const __length of __input.purpose === 'runtime' ? [0, 31, 33] : [1, 31, 32, 33]) {
      rejects_claim({ ...__input, plain_hash: Buffer.alloc(__length) }, /plain hash/)
    }
    rejects_claim({ ...__input, cipher_hash: new Uint8Array(32) as Buffer }, /hash bytes/)
    rejects_claim({ ...__input, plain_hash: '' as unknown as Buffer }, /hash bytes/)
  }

})

test('A7MC lease v2 follows client integer, semver, and lifetime limits', () => {

  const __input = lease_input()
  for (const __field of ['generation', 'issued_at', 'not_before', 'expires_at', 'sequence'] as const) {
    for (const __invalid of [-1n, 1n << 64n, 1 as unknown as bigint]) {
      rejects_claim({ ...__input, [__field]: __invalid }, /u64/)
    }
  }
  for (const __field of ['generation', 'sequence'] as const) {
    rejects_claim({ ...__input, [__field]: 0n }, /generation or sequence/)
  }
  rejects_claim({ ...__input, not_before: __input.issued_at - 1n }, /time range/)
  rejects_claim({ ...__input, expires_at: __input.not_before }, /time range/)
  rejects_claim({ ...__input, expires_at: __input.issued_at + 91n }, /time range/)
  assert.doesNotThrow(() => protocol.a7mc_encode_lease_v2({ ...__input, not_before: __input.issued_at }))

  for (const __version of ['01.2.3', '1.2', '1.2.3-01', '1.2.3+', '1.2.3+é', '1.2.3\n', '18446744073709551616.0.0']) {
    rejects_claim({ ...__input, min_client_version: __version }, /minimum version|u64/)
  }
  for (const __version of ['0.0.0', '1.2.3-0', '1.2.3-alpha.1+build.01', '18446744073709551615.0.0']) {
    assert.doesNotThrow(() => protocol.a7mc_encode_lease_v2({ ...__input, min_client_version: __version }))
  }

})

test('A7MC lease v2 signatures bind purpose and both release identities', () => {

  const __input      = lease_input()
  const __public    = Buffer.from(__fixture.signing.public_spki_der_hex, 'hex')
  const __signature = Buffer.from(__fixture.vectors[0].signature_raw64_hex, 'hex')
  const __changes: Partial<a7mc_lease_v2_input>[] = [
    { purpose: 'bootstrapper', plain_hash: Buffer.alloc(0) },
    { release_id: '77777777-7777-4777-8777-777777777777' },
    { build_id: 'different-auth-build' },
    { cipher_hash: Buffer.alloc(32, 0x55) },
    { plain_hash: Buffer.alloc(32, 0x56) },
    { client_release_id: '88888888-8888-4888-8888-888888888888' },
    { client_build_id: 'different-client-build' },
  ]
  for (const __change of __changes) {
    const __transcript = protocol.a7mc_lease_v2_transcript({ ...__input, ...__change })
    assert.equal(protocol.a7mc_server_verify(__public, __transcript, __signature), false)
  }

})

test('A7MC lease v1 keeps its previous shape and validation', () => {

  const __input = { ...lease_input(), min_client_version: '1.0.0', not_before: 1787418000n }
  const __body  = JSON.parse(protocol.a7mc_encode_lease(__input).toString('utf8'))
  assert.equal(__body.length, 14)
  assert.equal(__body[0], 1)
  assert.throws(() => protocol.a7mc_encode_lease({ ...__input, plain_hash: Buffer.alloc(0) }), /plain hash/)
  assert.throws(() => protocol.a7mc_encode_lease({ ...__input, min_client_version: '1.0.0-beta' }), /minimum version/)
  assert.throws(() => protocol.a7mc_encode_lease({ ...__input, not_before: __input.issued_at + 1n }), /time range/)
  assert.doesNotThrow(() => protocol.a7mc_encode_lease({ ...__input, generation: 0n, sequence: 0n }))

})
