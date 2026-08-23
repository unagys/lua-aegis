import assert                         from 'node:assert/strict'
import { createCipheriv, createHash }   from 'node:crypto'
import { closeSync, openSync }         from 'node:fs'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir }                      from 'node:os'
import { join }                        from 'node:path'
import test                            from 'node:test'
import {
  a7mc_parse_release_manifest,
  a7mc_parse_release_import_args,
  a7mc_read_dek_fd,
  a7mc_read_import_frame_fd,
  a7mc_read_release_core,
  a7mc_read_release_manifest,
  a7mc_release_dek_commitment,
  a7mc_release_dek_context,
  a7mc_root_kek_kid,
  a7mc_reject_release_env,
  a7mc_seal_release_dek,
  a7mc_verify_release_core,
}                                     from '@core/auth/a7mc_release_import'
import { a7mc_open }                   from '@core/crypto/a7mc_seal'

const __script_id = '11111111-1111-4111-8111-111111111111'
const __wasm_core = 'AGFzbQEAAAABFANgBH5+fn4BfmAAAGAEf35+fgF+AwQDAAECBhoFfgFCAAt+AUIAC34BQgALfgFCAAt/AUEACwcrAwlhN21jX2JpbmQAAAphN21jX2NsZWFyAAEOYTdtY19hdXRob3JpemUAAgqhAQMtACAAJAAgASQBIAIkAiADJANBASQEIAAgAUINiYUgAkIfiYUgA0IRioVCAYQLFgBCACQAQgAkAUIAJAJCACQDQQAkBAtaACMERQR+QgAFIABBAUYgAEECRnIEfiABQhGJIAJCHYqFIAOFIwCFIwFCC4mFIwJCF4qFIwOFIACtQqvw0/Sv7ry3PH6FQsXEj9z+m9OrwQCFQgGEBUIACwsL'
const __manifest  = {
  schema            : 'a7mc-release/1',
  script_id         : __script_id,
  build_id          : 'a7mc-win-1.0.0-20260823.3',
  algorithm         : 'aes-256-gcm',
  client_version    : '1.0.0',
  min_client_version: '1.0.0',
  ciphertext_size   : 399,
  cipher_hash       : 'k2VXlKHzJYTAfcLzLFciuMUMa84YA29Z0nkgcI4GE_E',
  plain_hash        : '7xeHMrBXl_RUkResC7jn5diNlTFUK-XEAyMEyEmGOxs',
  core_nonce        : 'HAW07BEBYWknM-bz',
  core_tag          : 'rGoPJBzn48sdGmDz5Ea-Ew',
} as const

function manifest_source(patch?: Record<string, unknown>): string {

  return JSON.stringify({ ...__manifest, ...patch })

}

function import_frame(manifest: string, core: Buffer, dek: Buffer, trailing = Buffer.alloc(0)): Buffer {

  const __manifest = Buffer.from(manifest, 'utf8')
  const __manifest_size = Buffer.alloc(4)
  const __core_size     = Buffer.alloc(4)
  __manifest_size.writeUInt32BE(__manifest.length)
  __core_size.writeUInt32BE(core.length)
  return Buffer.concat([
    Buffer.from('A7I1', 'ascii'), __manifest_size, __manifest,
    __core_size, core, dek, trailing,
  ])

}

async function with_fd(bytes: Buffer, run: (fd: number) => void): Promise<void> {

  const __dir  = await mkdtemp(join(tmpdir(), 'a7mc-dek-'))
  const __path = join(__dir, 'input.bin')
  await writeFile(__path, bytes)
  const __fd = openSync(__path, 'r')
  try {
    run(__fd)
  } finally {
    closeSync(__fd)
    await rm(__dir, { recursive: true, force: true })
  }

}

test('A7MC release manifest accepts the exact Windows release candidate metadata', async () => {

  const __fixture = await readFile(new URL('./fixtures/a7mc_release_v1.json', import.meta.url), 'utf8')
  assert.deepEqual(JSON.parse(__fixture), __manifest)
  const __parsed = a7mc_parse_release_manifest(__fixture)
  assert.equal(__parsed.schema, 'a7mc-release/1')
  assert.equal(__parsed.script_id, __script_id)
  assert.equal(__parsed.build_id, 'a7mc-win-1.0.0-20260823.3')
  assert.equal(__parsed.client_version, '1.0.0')
  assert.equal(__parsed.min_client_version, '1.0.0')
  assert.equal(__parsed.ciphertext_size, 399)
  assert.equal(__parsed.cipher_hash.toString('base64url'), __manifest.cipher_hash)
  assert.equal(__parsed.plain_hash.toString('base64url'), __manifest.plain_hash)
  assert.equal(__parsed.core_nonce.toString('base64url'), __manifest.core_nonce)
  assert.equal(__parsed.core_tag.toString('base64url'), __manifest.core_tag)

})

test('A7MC release manifest rejects ambiguity, unknown fields, and non-canonical values', () => {

  const __valid = manifest_source()
  assert.throws(() => a7mc_parse_release_manifest(__valid.replace(
    `"script_id":"${__script_id}"`,
    `"script_id":"${__script_id}","script_id":"${__script_id}"`,
  )), /fields/)
  assert.throws(() => a7mc_parse_release_manifest(__valid.replace('"script_id"', '"scr\\u0069pt_id"')), /fields/)
  assert.throws(() => a7mc_parse_release_manifest(manifest_source({ extra: true })), /fields/)
  assert.throws(() => a7mc_parse_release_manifest(manifest_source({ cipher_hash: `${__manifest.cipher_hash}=` })), /cipher hash/)
  assert.throws(() => a7mc_parse_release_manifest(manifest_source({ core_nonce: 'AA' })), /core nonce/)
  assert.throws(() => a7mc_parse_release_manifest(manifest_source({ ciphertext_size: 0 })), /values/)
  assert.throws(() => a7mc_parse_release_manifest(manifest_source({ ciphertext_size: 1024 * 1024 + 1 })), /values/)
  assert.throws(() => a7mc_parse_release_manifest(manifest_source({ client_version: '0.9.9' })), /values/)
  assert.throws(() => a7mc_parse_release_manifest(manifest_source({ client_version: '1000000000.0.0' })), /values/)
  assert.throws(() => a7mc_parse_release_manifest(`\ufeff${__valid}`), /manifest/)

})

test('A7MC public manifest reader rejects symlinks and accepts one stable regular file', async () => {

  const __dir  = await mkdtemp(join(tmpdir(), 'a7mc-manifest-'))
  const __path = join(__dir, 'release.json')
  const __link = join(__dir, 'release-link.json')
  await writeFile(__path, manifest_source(), 'utf8')
  await symlink(__path, __link)
  try {
    const __parsed = await a7mc_read_release_manifest(__path)
    assert.equal(__parsed.ciphertext_size, 399)
    await assert.rejects(a7mc_read_release_manifest(__link), /manifest file/)
  } finally {
    await rm(__dir, { recursive: true, force: true })
  }

})

test('A7MC public core reader requires one exact regular ciphertext file and hash', async () => {

  const __dir  = await mkdtemp(join(tmpdir(), 'a7mc-core-'))
  const __path = join(__dir, 'core.bin')
  const __link = join(__dir, 'core-link.bin')
  const __core = Buffer.alloc(399, 0x41)
  const __source = manifest_source({
    ciphertext_size: __core.length,
    cipher_hash    : createHash('sha256').update(__core).digest('base64url'),
  })
  await writeFile(__path, __core)
  await symlink(__path, __link)
  try {
    const __manifest = a7mc_parse_release_manifest(__source)
    const __read     = await a7mc_read_release_core(__path, __manifest)
    assert.deepEqual(__read, __core)
    __read.fill(0)
    await assert.rejects(a7mc_read_release_core(__link, __manifest), /core file/)
    const __wrong = a7mc_parse_release_manifest(manifest_source({
      ciphertext_size: __core.length,
      cipher_hash    : Buffer.alloc(32, 0x42).toString('base64url'),
    }))
    await assert.rejects(a7mc_read_release_core(__path, __wrong), /hash mismatch/)
  } finally {
    __core.fill(0)
    await rm(__dir, { recursive: true, force: true })
  }

})

test('A7I1 frame reader locks manifest, ciphertext, DEK, and EOF ordering', async () => {

  assert.equal(import_frame(
    Buffer.from([1, 2, 3]).toString('latin1'),
    Buffer.from([0xaa, 0xbb]),
    Buffer.from(Array.from({ length: 32 }, (_, __index) => __index)),
  ).toString('hex'), '413749310000000301020300000002aabb000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f')

  const __core = Buffer.alloc(399, 0x51)
  const __dek  = Buffer.alloc(32, 0x52)
  const __source = manifest_source({
    ciphertext_size: __core.length,
    cipher_hash    : createHash('sha256').update(__core).digest('base64url'),
  })
  await with_fd(import_frame(__source, __core, __dek), __fd => {
    const __frame = a7mc_read_import_frame_fd(__fd)
    assert.equal(__frame.manifest.build_id, __manifest.build_id)
    assert.deepEqual(__frame.core, __core)
    assert.deepEqual(__frame.dek, __dek)
    __frame.core.fill(0)
    __frame.dek.fill(0)
  })
  await with_fd(import_frame(__source, __core, __dek, Buffer.from([0])), __fd => {
    assert.throws(() => a7mc_read_import_frame_fd(__fd), /trailing/)
  })
  await with_fd(import_frame(__source, __core, __dek).subarray(0, -1), __fd => {
    assert.throws(() => a7mc_read_import_frame_fd(__fd), /truncated/)
  })
  await with_fd(Buffer.concat([Buffer.from('BAD1'), import_frame(__source, __core, __dek).subarray(4)]), __fd => {
    assert.throws(() => a7mc_read_import_frame_fd(__fd), /magic/)
  })
  __core.fill(0)
  __dek.fill(0)

})

test('A7MC release importer rejects duplicated argv and environment inputs', () => {

  assert.deepEqual(a7mc_parse_release_import_args(['--commit', '--frame-fd', '0']), {
    mode: 'commit', frame_fd: 0,
  })
  assert.deepEqual(a7mc_parse_release_import_args([
    '--check', '--manifest', '/tmp/release.json', '--core', '/tmp/core.bin',
  ]), {
    mode: 'check', manifest_path: '/tmp/release.json', core_path: '/tmp/core.bin',
  })
  assert.throws(() => a7mc_parse_release_import_args(['--commit', '--commit', '--frame-fd', '0']), /exactly one/)
  assert.throws(() => a7mc_parse_release_import_args(['--commit', '--frame-fd', '0', '--frame-fd', '0']), /frame-fd/)
  assert.throws(() => a7mc_parse_release_import_args(['--commit', '--frame-fd', '00']), /frame-fd/)
  assert.throws(() => a7mc_parse_release_import_args([
    '--commit', '--frame-fd', '0', '--manifest', '/tmp/release.json',
  ]), /use --check/)
  assert.doesNotThrow(() => a7mc_reject_release_env({ A7MC_SCRIPT_ALLOWLIST: __script_id }))
  assert.throws(() => a7mc_reject_release_env({ A7MC_RELEASE_BUILD_ID: __manifest.build_id }), /environment/)
  assert.throws(() => a7mc_reject_release_env({ A7MC_RELEASE_DEK: '' }), /environment/)

})

test('A7MC core verifier locks empty-AAD GCM and both WASM capability vectors', () => {

  const __plain  = Buffer.from(__wasm_core, 'base64')
  const __dek    = Buffer.alloc(32, 0x61)
  const __nonce  = Buffer.alloc(12, 0x62)
  const __cipher = createCipheriv('aes-256-gcm', __dek, __nonce, { authTagLength: 16 })
  __cipher.setAAD(Buffer.alloc(0), { plaintextLength: __plain.length })
  const __core = Buffer.concat([__cipher.update(__plain), __cipher.final()])
  const __tag  = __cipher.getAuthTag()
  const __manifest_value = a7mc_parse_release_manifest(manifest_source({
    ciphertext_size: __core.length,
    cipher_hash    : createHash('sha256').update(__core).digest('base64url'),
    plain_hash     : createHash('sha256').update(__plain).digest('base64url'),
    core_nonce     : __nonce.toString('base64url'),
    core_tag       : __tag.toString('base64url'),
  }))
  try {
    assert.doesNotThrow(() => a7mc_verify_release_core(__manifest_value, __core, __dek))
    const __bad_tag = a7mc_parse_release_manifest(manifest_source({
      ciphertext_size: __core.length,
      cipher_hash    : createHash('sha256').update(__core).digest('base64url'),
      plain_hash     : createHash('sha256').update(__plain).digest('base64url'),
      core_nonce     : __nonce.toString('base64url'),
      core_tag       : Buffer.alloc(16, 0x63).toString('base64url'),
    }))
    assert.throws(() => a7mc_verify_release_core(__bad_tag, __core, __dek))
  } finally {
    __plain.fill(0)
    __dek.fill(0)
    __nonce.fill(0)
    __core.fill(0)
    __tag.fill(0)
  }

})

test('A7MC release CLI keeps the raw DEK inside one framed descriptor and clears sealed buffers', async () => {

  const __source = await readFile(new URL('../scripts/a7mc_release_import.ts', import.meta.url), 'utf8')
  assert.match(__source, /a7mc_read_import_frame_fd\(__args\.frame_fd\)/)
  assert.match(__source, /a7mc_verify_release_core\(frame\.manifest, frame\.core, frame\.dek\)/)
  assert.match(__source, /a7mc_seal_release_dek/)
  assert.match(__source, /__sealed\?\.ciphertext\.fill\(0\)/)
  assert.match(__source, /NODE_ENV !== 'production'/)
  assert.match(__source, /a7mc_script_allowed/)
  assert.match(__source, /a7mc_release_target/)
  assert.match(__source, /a7mc_reject_release_env\(process\.env\)/)
  assert.doesNotMatch(__source, /process\.env\.[A-Z0-9_]*DEK/)
  assert.doesNotMatch(__source, /--dek/i)

})

test('A7MC DEK descriptor reader accepts exactly 32 bytes and rejects adjacent lengths', async () => {

  await with_fd(Buffer.alloc(31, 0x31), __fd => {
    assert.throws(() => a7mc_read_dek_fd(__fd), /exactly 32 bytes/)
  })
  await with_fd(Buffer.alloc(33, 0x33), __fd => {
    assert.throws(() => a7mc_read_dek_fd(__fd), /exactly 32 bytes/)
  })
  await with_fd(Buffer.alloc(32, 0x32), __fd => {
    const __dek = a7mc_read_dek_fd(__fd)
    assert.deepEqual(__dek, Buffer.alloc(32, 0x32))
    __dek.fill(0)
  })

})

test('A7MC release sealing binds the release UUID and zeroizes both raw keys', () => {

  const __release_id = '44444444-4444-4444-8444-444444444444'
  const __root        = Buffer.alloc(32, 0x41)
  const __dek         = Buffer.alloc(32, 0x42)
  const __root_copy   = Buffer.from(__root)
  const __dek_copy    = Buffer.from(__dek)
  const __sealed      = a7mc_seal_release_dek(__root, __release_id, __dek)
  try {
    assert.deepEqual(__root, Buffer.alloc(32))
    assert.deepEqual(__dek, Buffer.alloc(32))
    const __opened = a7mc_open(__root_copy, __sealed, a7mc_release_dek_context(__release_id))
    assert.deepEqual(__opened, __dek_copy)
    __opened.fill(0)
    assert.throws(() => a7mc_open(
      __root_copy,
      __sealed,
      a7mc_release_dek_context('55555555-5555-4555-8555-555555555555'),
    ))
  } finally {
    __root_copy.fill(0)
    __dek_copy.fill(0)
    __sealed.ciphertext.fill(0)
    __sealed.iv.fill(0)
    __sealed.tag.fill(0)
  }

})

test('A7MC release key identifiers are domain-separated and DEK commitments are keyed', () => {

  const __root      = Buffer.alloc(32, 0x71)
  const __other     = Buffer.alloc(32, 0x72)
  const __dek       = Buffer.alloc(32, 0x73)
  const __other_dek = Buffer.alloc(32, 0x74)
  const __kid       = a7mc_root_kek_kid(__root)
  const __commit    = a7mc_release_dek_commitment(__root, __dek)
  const __changed   = a7mc_release_dek_commitment(__root, __other_dek)
  try {
    assert.match(__kid, /^[A-Za-z0-9_-]{43}$/)
    assert.notEqual(__kid, a7mc_root_kek_kid(__other))
    assert.equal(__commit.length, 32)
    assert.notDeepEqual(__commit, __changed)
    assert.deepEqual(__root, Buffer.alloc(32, 0x71))
    assert.deepEqual(__dek, Buffer.alloc(32, 0x73))
  } finally {
    __root.fill(0)
    __other.fill(0)
    __dek.fill(0)
    __other_dek.fill(0)
    __commit.fill(0)
    __changed.fill(0)
  }

})
