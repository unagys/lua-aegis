import {
  createPrivateKey,
  createPublicKey,
  type KeyObject,
}                                  from 'node:crypto'
import { constants }                from 'node:fs'
import { lstat, open }               from 'node:fs/promises'
import { dirname }                   from 'node:path'
import * as a7mc_dal                from '@core/database/dal/a7mc'
import { a7mc_server_kid }          from '@core/crypto/a7mc_protocol'

export interface a7mc_keys {
  root_kek       : Buffer
  signing_private: KeyObject
  signing_spki   : Buffer
  signing_kid    : string
}

export interface a7mc_signing_registry {
  current_kid : string
  current_spki: Buffer
  next_kid    : string
  next_spki   : Buffer
}

let __keys: Promise<a7mc_keys> | null = null

function decode_fixture(name: string): Buffer {

  if (process.env.NODE_ENV === 'production' || process.env.A7MC_FIXTURE_SECRETS !== '1') {
    throw new Error(`fixture secret ${name} is disabled`)
  }
  const __value = process.env[name]
  if (!__value) throw new Error(`missing fixture secret ${name}`)
  const __decoded = Buffer.from(__value, 'base64')
  if (__decoded.toString('base64') !== __value) throw new Error(`invalid fixture secret ${name}`)
  return __decoded

}

async function read_secret_file(env_name: string): Promise<Buffer> {

  const __path = process.env[env_name]
  if (!__path) throw new Error(`missing ${env_name}`)
  const __dir_stat = await lstat(dirname(__path))
  const __stat     = await lstat(__path)
  if (__dir_stat.isSymbolicLink() || !__dir_stat.isDirectory()) throw new Error(`invalid ${env_name} directory`)
  if (__stat.isSymbolicLink() || !__stat.isFile() || __stat.size < 1 || __stat.size > 16 * 1024) {
    throw new Error(`invalid ${env_name} file`)
  }
  if (process.env.NODE_ENV === 'production') {
    const __uid = process.getuid?.()
    const __gid = process.getgid?.()
    if (__uid === undefined || __gid === undefined || __uid === 0) {
      throw new Error('A7MC runtime must use a dedicated non-root identity')
    }
    if (__dir_stat.uid !== 0 || __dir_stat.gid !== __gid || (__dir_stat.mode & 0o777) !== 0o750) {
      throw new Error(`${env_name} directory ownership or mode mismatch`)
    }
    if (__stat.uid !== 0 || __stat.gid !== __gid || (__stat.mode & 0o777) !== 0o640) {
      throw new Error(`${env_name} ownership or mode mismatch`)
    }
    if ((__stat.mode & 0o022) !== 0) throw new Error(`${env_name} must not be group/world writable`)
  }

  const __handle = await open(__path, constants.O_RDONLY | constants.O_NOFOLLOW)
  let __text: string
  try {
    __text = (await __handle.readFile('utf8')).trim()
  } finally {
    await __handle.close()
  }
  const __decoded = Buffer.from(__text, 'base64')
  if (__decoded.length === 0 || __decoded.toString('base64') !== __text) throw new Error(`invalid ${env_name} base64`)
  return __decoded

}

async function secret(env_name: string, fixture_name: string): Promise<Buffer> {

  if (process.env.A7MC_FIXTURE_SECRETS === '1' && process.env.NODE_ENV !== 'production') {
    return decode_fixture(fixture_name)
  }
  return read_secret_file(env_name)

}

/**
 * @description load one independent root KEK buffer for a short-lived release import.
 * @returns {Promise<Buffer>} validated 32-byte root KEK that the caller must zero
 */
export async function a7mc_load_root_kek(): Promise<Buffer> {

  const __root_kek = await secret('A7MC_ROOT_KEK_FILE', 'A7MC_TEST_ROOT_KEK_B64')
  if (__root_kek.length !== 32) {
    __root_kek.fill(0)
    throw new Error('A7MC root KEK must be 32 bytes')
  }
  return __root_kek

}

/**
 * @description verify the protected active private key and the active/next public DB registry.
 * @returns {Promise<a7mc_signing_registry>} validated current and next public signing identities
 */
export async function a7mc_load_signing_registry(): Promise<a7mc_signing_registry> {

  const __pkcs8 = await secret('A7MC_SIGNING_ACTIVE_PRIVATE_KEY_FILE', 'A7MC_TEST_SIGNING_PK8_B64')
  let __private: KeyObject
  try {
    __private = createPrivateKey({ key: __pkcs8, format: 'der', type: 'pkcs8' })
  } finally {
    __pkcs8.fill(0)
  }
  if (__private.asymmetricKeyType !== 'ed25519') throw new Error('A7MC signing key must be Ed25519 PKCS8')

  const __current_public = createPublicKey(__private)
  const __current_spki   = __current_public.export({ format: 'der', type: 'spki' })
  const __current_kid    = a7mc_server_kid(__current_public)
  const __rows           = await a7mc_dal.a7mc_signing_keys()
  const __active         = __rows.filter(row => row.state === 'active')
  const __staged         = __rows.filter(row => row.state === 'staged')
  if (__rows.length !== 2 || __active.length !== 1 || __staged.length !== 1) {
    throw new Error('A7MC signing registry requires one active and one next key')
  }

  const __active_spki = a7mc_dal.a7mc_decode_bytea(__active[0].spki_der)
  const __next_spki   = a7mc_dal.a7mc_decode_bytea(__staged[0].spki_der)
  const __next_public = createPublicKey({ key: __next_spki, format: 'der', type: 'spki' })
  const __next_kid    = a7mc_server_kid(__next_public)
  if (__next_public.asymmetricKeyType !== 'ed25519'
      || __active[0].kid !== __current_kid || !__active_spki.equals(__current_spki)
      || __staged[0].kid !== __next_kid || __next_kid === __current_kid
      || __next_spki.equals(__current_spki)) {
    throw new Error('A7MC signing registry metadata mismatch')
  }
  return { current_kid: __current_kid, current_spki: __current_spki, next_kid: __next_kid, next_spki: __next_spki }

}

async function load_keys(verify_db: boolean): Promise<a7mc_keys> {

  const __root_kek = await a7mc_load_root_kek()

  try {
    const __pkcs8 = await secret('A7MC_SIGNING_ACTIVE_PRIVATE_KEY_FILE', 'A7MC_TEST_SIGNING_PK8_B64')
    let __private: KeyObject
    try {
      __private = createPrivateKey({ key: __pkcs8, format: 'der', type: 'pkcs8' })
    } finally {
      __pkcs8.fill(0)
    }
    if (__private.asymmetricKeyType !== 'ed25519') throw new Error('A7MC signing key must be Ed25519 PKCS8')

    const __public = createPublicKey(__private)
    const __spki   = __public.export({ format: 'der', type: 'spki' })
    const __kid    = a7mc_server_kid(__public)

    if (verify_db) {
      const __rows   = await a7mc_dal.a7mc_signing_keys()
      const __active = __rows.find(row => row.state === 'active')
      if (!__active || __active.kid !== __kid
          || !a7mc_dal.a7mc_decode_bytea(__active.spki_der).equals(__spki)) {
        throw new Error('A7MC active signing key does not match database metadata')
      }
    }

    return {
      root_kek       : __root_kek,
      signing_private: __private,
      signing_spki   : __spki,
      signing_kid    : __kid,
    }
  } catch (__error) {
    __root_kek.fill(0)
    throw __error
  }

}

/**
 * @description load and validate production A7MC keys once per process, failing closed.
 * @param {{ verify_db?: boolean }} [options] require active DB metadata match by default
 * @returns {Promise<a7mc_keys>} imported process key material
 */
export function a7mc_get_keys(options?: { verify_db?: boolean }): Promise<a7mc_keys> {

  if (options?.verify_db === false) {
    if (process.env.NODE_ENV === 'production') throw new Error('A7MC signing metadata verification cannot be disabled in production')
    return load_keys(false)
  }
  if (!__keys) __keys = load_keys(true)
  return __keys

}
