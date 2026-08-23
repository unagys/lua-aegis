import { createDecipheriv, createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { constants, readSync }         from 'node:fs'
import { lstat, open }                  from 'node:fs/promises'
import { isAbsolute }                  from 'node:path'
import { isatty }                      from 'node:tty'
import {
  a7mc_seal,
  type a7mc_sealed,
}                              from '@core/crypto/a7mc_seal'

const __manifest_schema = 'a7mc-release/1'
const __max_manifest     = 16 * 1024
const __max_ciphertext   = 1024 * 1024
const __uuid_pattern     = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const __build_pattern    = /^[A-Za-z0-9._-]{1,128}$/
const __semver_pattern   = /^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/
const __b64url_pattern   = /^[A-Za-z0-9_-]+$/
const __manifest_keys    = [
  'schema',
  'script_id',
  'build_id',
  'algorithm',
  'client_version',
  'min_client_version',
  'ciphertext_size',
  'cipher_hash',
  'plain_hash',
  'core_nonce',
  'core_tag',
] as const
const __frame_magic      = Buffer.from('A7I1', 'ascii')
const __wasm_exports     = ['a7mc_authorize', 'a7mc_bind', 'a7mc_clear'] as const
const __release_env_keys = [
  'A7MC_RELEASE_MANIFEST',
  'A7MC_RELEASE_MANIFEST_FILE',
  'A7MC_RELEASE_CORE',
  'A7MC_RELEASE_CORE_FILE',
  'A7MC_RELEASE_FRAME',
  'A7MC_RELEASE_FRAME_FILE',
  'A7MC_RELEASE_DEK',
  'A7MC_RELEASE_DEK_FILE',
  'A7MC_RELEASE_SCRIPT_ID',
  'A7MC_RELEASE_BUILD_ID',
  'A7MC_RELEASE_CLIENT_VERSION',
  'A7MC_RELEASE_MIN_CLIENT_VERSION',
  'A7MC_RELEASE_CIPHER_HASH',
  'A7MC_RELEASE_PLAIN_HASH',
  'A7MC_RELEASE_CORE_NONCE',
  'A7MC_RELEASE_CORE_TAG',
] as const

export interface a7mc_release_manifest {
  schema            : 'a7mc-release/1'
  script_id         : string
  build_id          : string
  algorithm         : 'aes-256-gcm'
  client_version    : string
  min_client_version: string
  ciphertext_size   : number
  cipher_hash       : Buffer
  plain_hash        : Buffer
  core_nonce        : Buffer
  core_tag          : Buffer
}

export interface a7mc_release_import_frame {
  manifest: a7mc_release_manifest
  core    : Buffer
  dek     : Buffer
}

export type a7mc_release_import_args = {
  mode         : 'check'
  manifest_path: string
  core_path    : string
} | {
  mode    : 'commit'
  frame_fd: number
}

interface a7mc_core_exports {
  a7mc_bind     : (w0: bigint, w1: bigint, w2: bigint, w3: bigint) => bigint
  a7mc_clear    : () => void
  a7mc_authorize: (cap: number, generation: bigint, sequence: bigint, epoch: bigint) => bigint
}

function valid_fd(fd: number): boolean {

  return Number.isSafeInteger(fd) && fd >= 0 && fd <= 1024 && fd !== 1 && fd !== 2 && !isatty(fd)

}

/**
 * @description reject release material duplicated outside the locked CLI or A7I1 frame.
 * @param {Readonly<Record<string, string | undefined>>} source process environment
 * @returns {void}
 */
export function a7mc_reject_release_env(source: Readonly<Record<string, string | undefined>>): void {

  for (const __key of __release_env_keys) {
    if (Object.prototype.hasOwnProperty.call(source, __key)) {
      throw new Error(`duplicate A7MC release input in environment: ${__key}`)
    }
  }

}

/**
 * @description parse the only two supported release importer argument layouts.
 * @param {string[]} argv process arguments after the script path
 * @returns {a7mc_release_import_args} exact import mode
 */
export function a7mc_parse_release_import_args(argv: string[]): a7mc_release_import_args {

  let __mode: 'check' | 'commit' | null = null
  let __manifest_path: string | null     = null
  let __core_path: string | null         = null
  let __frame_fd: number | null          = null

  for (let __index = 0; __index < argv.length; __index += 1) {
    const __arg = argv[__index]
    if (__arg === '--check' || __arg === '--commit') {
      if (__mode) throw new Error('choose exactly one of --check or --commit')
      __mode = __arg.slice(2) as 'check' | 'commit'
      continue
    }
    if (__arg === '--manifest') {
      if (__manifest_path !== null || __index + 1 >= argv.length) throw new Error('invalid --manifest argument')
      __manifest_path = argv[++__index]
      continue
    }
    if (__arg === '--core') {
      if (__core_path !== null || __index + 1 >= argv.length) throw new Error('invalid --core argument')
      __core_path = argv[++__index]
      continue
    }
    if (__arg === '--frame-fd') {
      if (__frame_fd !== null || __index + 1 >= argv.length || !/^(0|[1-9][0-9]{0,3})$/.test(argv[__index + 1])) {
        throw new Error('invalid --frame-fd argument')
      }
      __frame_fd = Number(argv[++__index])
      continue
    }
    throw new Error('unknown A7MC release import argument')
  }

  if (__mode === 'check' && __manifest_path && __core_path && __frame_fd === null) {
    return { mode: 'check', manifest_path: __manifest_path, core_path: __core_path }
  }
  if (__mode === 'commit' && __frame_fd !== null && __manifest_path === null && __core_path === null) {
    return { mode: 'commit', frame_fd: __frame_fd }
  }
  throw new Error('use --check with --manifest/--core or --commit with --frame-fd')

}

function read_exact(fd: number, length: number, name: string): Buffer {

  const __bytes = Buffer.alloc(length)
  try {
    let __offset = 0
    while (__offset < length) {
      const __read = readSync(fd, __bytes, __offset, length - __offset, null)
      if (__read === 0) break
      __offset += __read
    }
    if (__offset !== length) throw new Error(`truncated A7MC import ${name}`)
    return __bytes
  } catch (__error) {
    __bytes.fill(0)
    throw __error
  }

}

function verify_core_bytes(core: Buffer, manifest: a7mc_release_manifest): void {

  if (core.length !== manifest.ciphertext_size || core.length < 1 || core.length > __max_ciphertext) {
    throw new Error('invalid A7MC release core length')
  }
  const __hash = createHash('sha256').update(core).digest()
  try {
    if (!timingSafeEqual(__hash, manifest.cipher_hash)) throw new Error('A7MC release core hash mismatch')
  } finally {
    __hash.fill(0)
  }

}

function read_uleb32(bytes: Uint8Array, offset: number): { offset: number; value: number } {

  let __value = 0
  for (let __index = 0; __index < 5; __index += 1) {
    if (offset >= bytes.length) throw new Error('invalid A7MC release core WASM sections')
    const __byte = bytes[offset++]
    __value += (__byte & 0x7f) * (2 ** (7 * __index))
    if ((__byte & 0x80) === 0) {
      if (!Number.isSafeInteger(__value) || __value > 0xffffffff) {
        throw new Error('invalid A7MC release core WASM sections')
      }
      return { offset, value: __value }
    }
  }
  throw new Error('invalid A7MC release core WASM sections')

}

function reject_wasm_start(bytes: Uint8Array): void {

  if (bytes.length < 8 || !Buffer.from(bytes.subarray(0, 8)).equals(Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]))) {
    throw new Error('invalid A7MC release core WASM header')
  }
  let __offset = 8
  while (__offset < bytes.length) {
    const __section = bytes[__offset++]
    const __size    = read_uleb32(bytes, __offset)
    __offset = __size.offset
    if (__section === 8) throw new Error('A7MC release core must not have a start function')
    if (__size.value > bytes.length - __offset) throw new Error('invalid A7MC release core WASM sections')
    __offset += __size.value
  }

}

function core_exports(instance: WebAssembly.Instance): a7mc_core_exports {

  const __exports = instance.exports as Record<string, WebAssembly.ExportValue>
  return {
    a7mc_bind     : __exports.a7mc_bind as a7mc_core_exports['a7mc_bind'],
    a7mc_clear    : __exports.a7mc_clear as a7mc_core_exports['a7mc_clear'],
    a7mc_authorize: __exports.a7mc_authorize as a7mc_core_exports['a7mc_authorize'],
  }

}

function verify_core_instance(instance: WebAssembly.Instance, second_key: boolean): void {

  const __core = core_exports(instance)
  if (!second_key) {
    if (__core.a7mc_authorize(1, 1n, 1n, 1n) !== 0n
        || __core.a7mc_bind(1n, 2n, 3n, 4n) !== 0x0002000180004001n
        || __core.a7mc_authorize(1, 1n, 1n, 1n) !== 0x7d39b9a515150a6bn
        || __core.a7mc_authorize(2, 1n, 1n, 1n) !== 0x398aac3216a80217n
        || [0, 3, 0x7fffffff].some(__cap => __core.a7mc_authorize(__cap, 1n, 1n, 1n) !== 0n)
        || __core.a7mc_clear() !== undefined
        || __core.a7mc_authorize(1, 1n, 1n, 1n) !== 0n) {
      throw new Error('A7MC release core self-test failed')
    }
    return
  }

  const __cap_one = __core.a7mc_authorize(1, 1n, 1n, 1n)
  if (__cap_one !== 0n
      || __core.a7mc_bind(5n, 6n, 7n, 8n) !== 0x000400038000c005n
      || __core.a7mc_authorize(1, 1n, 1n, 1n) !== 0x7d39b1a515152a63n
      || __core.a7mc_authorize(1, 1n, 1n, 1n) === 0x7d39b9a515150a6bn
      || __core.a7mc_authorize(2, 1n, 1n, 1n) !== 0x398aa43216a8221fn
      || __core.a7mc_clear() !== undefined) {
    throw new Error('A7MC release core second-key self-test failed')
  }

}

function decode_b64url(value: unknown, name: string, length: number): Buffer {

  if (typeof value !== 'string' || !__b64url_pattern.test(value)) {
    throw new Error(`invalid A7MC release ${name}`)
  }
  const __decoded = Buffer.from(value, 'base64url')
  if (__decoded.length !== length || __decoded.toString('base64url') !== value) {
    __decoded.fill(0)
    throw new Error(`invalid A7MC release ${name}`)
  }
  return __decoded

}

function version_parts(value: string): number[] {

  return value.split('.').map(Number)

}

function version_at_least(value: string, minimum: string): boolean {

  const __value   = version_parts(value)
  const __minimum = version_parts(minimum)
  for (let __index = 0; __index < 3; __index += 1) {
    if (__value[__index] > __minimum[__index]) return true
    if (__value[__index] < __minimum[__index]) return false
  }
  return true

}

/**
 * @description parse the exact public encrypted-core release manifest schema.
 * @param {string} source UTF-8 JSON manifest
 * @returns {a7mc_release_manifest} validated decoded public fields
 */
export function a7mc_parse_release_manifest(source: string): a7mc_release_manifest {

  if (typeof source !== 'string' || source.length === 0 || Buffer.byteLength(source, 'utf8') > __max_manifest
      || source.charCodeAt(0) === 0xfeff || source.includes('\0')) {
    throw new Error('invalid A7MC release manifest')
  }

  let __raw: Record<string, unknown>
  try {
    const __parsed: unknown = JSON.parse(source)
    if (!__parsed || typeof __parsed !== 'object' || Array.isArray(__parsed)) {
      throw new Error('invalid A7MC release manifest')
    }
    __raw = __parsed as Record<string, unknown>
  } catch {
    throw new Error('invalid A7MC release manifest')
  }

  const __keys = Object.keys(__raw)
  if (__keys.length !== __manifest_keys.length
      || __keys.some(__key => !(__manifest_keys as readonly string[]).includes(__key))) {
    throw new Error('invalid A7MC release manifest fields')
  }
  for (const __key of __manifest_keys) {
    const __matches = source.match(new RegExp(`"${__key}"\\s*:`, 'g'))
    if (__matches?.length !== 1) throw new Error('invalid A7MC release manifest fields')
  }

  if (__raw.schema !== __manifest_schema || __raw.algorithm !== 'aes-256-gcm'
      || typeof __raw.script_id !== 'string' || !__uuid_pattern.test(__raw.script_id)
      || typeof __raw.build_id !== 'string' || !__build_pattern.test(__raw.build_id)
      || typeof __raw.client_version !== 'string' || !__semver_pattern.test(__raw.client_version)
      || typeof __raw.min_client_version !== 'string' || !__semver_pattern.test(__raw.min_client_version)
      || !version_at_least(__raw.client_version, __raw.min_client_version)
      || typeof __raw.ciphertext_size !== 'number' || !Number.isSafeInteger(__raw.ciphertext_size)
      || __raw.ciphertext_size < 1 || __raw.ciphertext_size > __max_ciphertext) {
    throw new Error('invalid A7MC release manifest values')
  }

  const __decoded: Buffer[] = []
  try {
    const __cipher_hash = decode_b64url(__raw.cipher_hash, 'cipher hash', 32)
    __decoded.push(__cipher_hash)
    const __plain_hash = decode_b64url(__raw.plain_hash, 'plain hash', 32)
    __decoded.push(__plain_hash)
    const __core_nonce = decode_b64url(__raw.core_nonce, 'core nonce', 12)
    __decoded.push(__core_nonce)
    const __core_tag = decode_b64url(__raw.core_tag, 'core tag', 16)
    __decoded.push(__core_tag)
    return {
      schema            : __manifest_schema,
      script_id         : __raw.script_id,
      build_id          : __raw.build_id,
      algorithm         : 'aes-256-gcm',
      client_version    : __raw.client_version,
      min_client_version: __raw.min_client_version,
      ciphertext_size   : __raw.ciphertext_size,
      cipher_hash       : __cipher_hash,
      plain_hash        : __plain_hash,
      core_nonce        : __core_nonce,
      core_tag          : __core_tag,
    }
  } catch (__error) {
    for (const __value of __decoded) __value.fill(0)
    throw __error
  }

}

/**
 * @description read and parse one public manifest without following a symlink.
 * @param {string} path absolute public manifest path
 * @returns {Promise<a7mc_release_manifest>} validated public manifest
 */
export async function a7mc_read_release_manifest(path: string): Promise<a7mc_release_manifest> {

  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('A7MC release manifest path must be absolute')
  const __path_stat = await lstat(path)
  if (__path_stat.isSymbolicLink() || !__path_stat.isFile() || __path_stat.size < 1 || __path_stat.size > __max_manifest) {
    throw new Error('invalid A7MC release manifest file')
  }

  const __handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const __stat = await __handle.stat()
    if (!__stat.isFile() || __stat.size !== __path_stat.size) throw new Error('A7MC release manifest changed during read')
    const __bytes = await __handle.readFile()
    let __source: string
    try {
      __source = new TextDecoder('utf-8', { fatal: true }).decode(__bytes)
    } finally {
      __bytes.fill(0)
    }
    return a7mc_parse_release_manifest(__source)
  } finally {
    await __handle.close()
  }

}

/**
 * @description read one immutable encrypted core and bind it to the public manifest hash.
 * @param {string} path absolute encrypted core path
 * @param {a7mc_release_manifest} manifest validated public manifest
 * @returns {Promise<Buffer>} ciphertext that the caller must zero
 */
export async function a7mc_read_release_core(
  path    : string,
  manifest: a7mc_release_manifest,
): Promise<Buffer> {

  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('A7MC release core path must be absolute')
  const __path_stat = await lstat(path)
  if (__path_stat.isSymbolicLink() || !__path_stat.isFile() || __path_stat.size !== manifest.ciphertext_size) {
    throw new Error('invalid A7MC release core file')
  }

  const __handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  let __bytes: Buffer | null = null
  try {
    const __stat = await __handle.stat()
    if (!__stat.isFile() || __stat.size !== __path_stat.size) throw new Error('A7MC release core changed during read')
    __bytes = await __handle.readFile()
    verify_core_bytes(__bytes, manifest)
    return __bytes
  } catch (__error) {
    __bytes?.fill(0)
    throw __error
  } finally {
    await __handle.close()
  }

}

/**
 * @description read one A7I1 manifest, ciphertext, and DEK frame from a non-TTY descriptor.
 * @param {number} fd anonymous input file descriptor
 * @returns {a7mc_release_import_frame} validated frame buffers that the caller must zero
 */
export function a7mc_read_import_frame_fd(fd: number): a7mc_release_import_frame {

  if (!valid_fd(fd)) throw new Error('invalid A7MC import file descriptor')

  let __manifest_bytes: Buffer | null = null
  let __core          : Buffer | null = null
  let __dek           : Buffer | null = null
  const __extra = Buffer.alloc(1)
  try {
    const __magic = read_exact(fd, 4, 'magic')
    try {
      if (!timingSafeEqual(__magic, __frame_magic)) throw new Error('invalid A7MC import frame magic')
    } finally {
      __magic.fill(0)
    }

    const __manifest_size_bytes = read_exact(fd, 4, 'manifest length')
    const __manifest_size       = __manifest_size_bytes.readUInt32BE(0)
    __manifest_size_bytes.fill(0)
    if (__manifest_size < 1 || __manifest_size > __max_manifest) throw new Error('invalid A7MC import manifest length')
    __manifest_bytes = read_exact(fd, __manifest_size, 'manifest')
    const __source = new TextDecoder('utf-8', { fatal: true }).decode(__manifest_bytes)
    const __manifest = a7mc_parse_release_manifest(__source)

    const __core_size_bytes = read_exact(fd, 4, 'core length')
    const __core_size       = __core_size_bytes.readUInt32BE(0)
    __core_size_bytes.fill(0)
    if (__core_size < 1 || __core_size > __max_ciphertext) throw new Error('invalid A7MC import core length')
    __core = read_exact(fd, __core_size, 'core')
    verify_core_bytes(__core, __manifest)

    __dek = read_exact(fd, 32, 'DEK')
    if (readSync(fd, __extra, 0, 1, null) !== 0) throw new Error('trailing A7MC import frame bytes')
    return { manifest: __manifest, core: __core, dek: __dek }
  } catch (__error) {
    __core?.fill(0)
    __dek?.fill(0)
    throw __error
  } finally {
    __manifest_bytes?.fill(0)
    __extra.fill(0)
  }

}

/**
 * @description authenticate, decrypt, hash, and execute the locked A7MC WASM release contract.
 * @param {a7mc_release_manifest} manifest validated public manifest
 * @param {Buffer} core encrypted core ciphertext
 * @param {Buffer} dek raw 32-byte release DEK
 * @returns {void}
 */
export function a7mc_verify_release_core(
  manifest: a7mc_release_manifest,
  core    : Buffer,
  dek     : Buffer,
): void {

  if (dek.length !== 32) throw new Error('A7MC DEK must be 32 bytes')
  verify_core_bytes(core, manifest)

  let __plain: Buffer | null = null
  let __wasm : Uint8Array<ArrayBuffer> | null = null
  try {
    const __decipher = createDecipheriv('aes-256-gcm', dek, manifest.core_nonce, { authTagLength: 16 })
    __decipher.setAAD(Buffer.alloc(0), { plaintextLength: core.length })
    __decipher.setAuthTag(manifest.core_tag)
    __plain = Buffer.concat([__decipher.update(core), __decipher.final()])
    if (__plain.length !== core.length) throw new Error('A7MC release core plaintext length mismatch')

    const __plain_hash = createHash('sha256').update(__plain).digest()
    try {
      if (!timingSafeEqual(__plain_hash, manifest.plain_hash)) throw new Error('A7MC release core plaintext hash mismatch')
    } finally {
      __plain_hash.fill(0)
    }

    __wasm          = Uint8Array.from(__plain)
    reject_wasm_start(__wasm)
    const __module  = new WebAssembly.Module(__wasm)
    const __imports = WebAssembly.Module.imports(__module)
    const __exports = WebAssembly.Module.exports(__module)
    if (__imports.length !== 0
        || __exports.length !== __wasm_exports.length
        || __exports.some(__export => __export.kind !== 'function')
        || [...__exports.map(__export => __export.name)].sort().join(',') !== [...__wasm_exports].sort().join(',')) {
      throw new Error('invalid A7MC release core WASM surface')
    }

    verify_core_instance(new WebAssembly.Instance(__module, {}), false)
    verify_core_instance(new WebAssembly.Instance(__module, {}), true)
  } finally {
    __wasm?.fill(0)
    __plain?.fill(0)
  }

}

/**
 * @description read exactly one raw 32-byte DEK from a non-TTY descriptor.
 * @param {number} fd anonymous input file descriptor
 * @returns {Buffer} raw DEK that the caller must zero
 */
export function a7mc_read_dek_fd(fd: number): Buffer {

  if (!valid_fd(fd)) {
    throw new Error('invalid A7MC DEK file descriptor')
  }

  const __dek   = Buffer.alloc(32)
  const __extra = Buffer.alloc(1)
  try {
    let __offset = 0
    while (__offset < __dek.length) {
      const __read = readSync(fd, __dek, __offset, __dek.length - __offset, null)
      if (__read === 0) break
      __offset += __read
    }
    if (__offset !== __dek.length || readSync(fd, __extra, 0, 1, null) !== 0) {
      throw new Error('A7MC DEK input must be exactly 32 bytes')
    }
    return __dek
  } catch (__error) {
    __dek.fill(0)
    throw __error
  } finally {
    __extra.fill(0)
  }

}

/**
 * @description build the exact database record binding for one release DEK.
 * @param {string} release_id canonical release UUID
 * @returns {string} AES-GCM AAD context
 */
export function a7mc_release_dek_context(release_id: string): string {

  if (!__uuid_pattern.test(release_id)) throw new Error('invalid A7MC release UUID')
  return `a7mc:release:${release_id}:dek`

}

/**
 * @description derive a public rotation identifier without exposing the root KEK.
 * @param {Buffer} root_kek root release KEK
 * @returns {string} base64url SHA-256 key identifier
 */
export function a7mc_root_kek_kid(root_kek: Buffer): string {

  if (root_kek.length !== 32) throw new Error('A7MC root KEK must be 32 bytes')
  return createHash('sha256')
    .update('A7MC-ROOT-KEK-KID-V1\0', 'ascii')
    .update(root_kek)
    .digest('base64url')

}

/**
 * @description bind import idempotency to the exact DEK without storing a raw key hash.
 * @param {Buffer} root_kek root release KEK
 * @param {Buffer} dek raw encrypted-core DEK
 * @returns {Buffer} keyed 32-byte DEK commitment
 */
export function a7mc_release_dek_commitment(root_kek: Buffer, dek: Buffer): Buffer {

  if (root_kek.length !== 32 || dek.length !== 32) throw new Error('A7MC release keys must be 32 bytes')
  return createHmac('sha256', root_kek)
    .update('A7MC-RELEASE-DEK-COMMITMENT-V1\0', 'ascii')
    .update(dek)
    .digest()

}

/**
 * @description seal a release DEK and zero both raw key inputs on every path.
 * @param {Buffer} root_kek root release KEK
 * @param {string} release_id canonical release UUID
 * @param {Buffer} dek raw encrypted-core DEK
 * @returns {a7mc_sealed} sealed DEK fields safe for database storage
 */
export function a7mc_seal_release_dek(root_kek: Buffer, release_id: string, dek: Buffer): a7mc_sealed {

  try {
    return a7mc_seal(root_kek, dek, a7mc_release_dek_context(release_id))
  } finally {
    root_kek.fill(0)
    dek.fill(0)
  }

}
