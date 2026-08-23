import { get_supabase }             from '@core/database/supabase'
import type {
  a7mc_device_row,
  a7mc_release_row,
  a7mc_session_row,
  a7mc_signing_key_row,
  a7mc_transition_row,
  project_row,
  script_row,
  unused_key_row,
  user_row,
}                                  from '@/models/db'

export interface a7mc_entitlement {
  source : 'users' | 'unused_keys'
  user   : user_row | null
  unused : unused_key_row | null
  script : script_row
  project: project_row
}

export interface a7mc_release_register_row {
  decision         : 'allow' | 'already_staged' | 'release_conflict' | 'script_disabled' | 'script_not_dedicated'
  release_id       : string | null
  import_request_id: string | null
  kek_kid          : string | null
}

export interface a7mc_release_target_row {
  project_id: string
  script_id : string
}

function bytea(value: Buffer): string {

  return `\\x${value.toString('hex')}`

}

function first_row<T>(value: unknown): T | null {

  if (!Array.isArray(value) || value.length === 0) return null
  return value[0] as T

}

/**
 * @description decode a Postgres bytea value returned through PostgREST.
 * @param {string} value bytea hex text
 * @returns {Buffer} raw bytes
 */
export function a7mc_decode_bytea(value: string): Buffer {

  if (typeof value !== 'string' || !/^\\x[0-9a-f]*$/i.test(value) || value.length % 2 !== 0) {
    throw new Error('invalid Postgres bytea')
  }
  return Buffer.from(value.slice(2), 'hex')

}

/**
 * @description resolve one dedicated license without reading or mutating Lua fingerprint state.
 * @param {string} script_id dedicated A7MC script UUID
 * @param {string} license raw 32-character license
 * @returns {Promise<a7mc_entitlement | null>} scoped entitlement
 */
export async function a7mc_entitlement_by_license(
  script_id: string,
  license  : string,
): Promise<a7mc_entitlement | null> {

  const __db = get_supabase()
  const { data: __script_data, error: __script_error } = await __db
    .from('scripts')
    .select('*')
    .eq('id', script_id)
    .maybeSingle()
  if (__script_error) throw __script_error
  const __script = (__script_data as script_row | null) ?? null
  if (!__script) return null

  const [
    { data: __user_data, error: __user_error },
    { data: __unused_data, error: __unused_error },
    { data: __project_data, error: __project_error },
  ] = await Promise.all([
    __db.from('users').select('*').eq('project_id', __script.project_id).eq('script_id', script_id).eq('user_key', license).maybeSingle(),
    __db.from('unused_keys').select('*').eq('project_id', __script.project_id).eq('script_id', script_id).eq('key', license).maybeSingle(),
    __db.from('projects').select('*').eq('id', __script.project_id).maybeSingle(),
  ])
  if (__user_error) throw __user_error
  if (__unused_error) throw __unused_error
  if (__project_error) throw __project_error
  const __user    = (__user_data as user_row | null) ?? null
  const __unused  = (__unused_data as unused_key_row | null) ?? null
  const __project = (__project_data as project_row | null) ?? null
  if ((!__user && !__unused) || (__user && __unused) || !__project) return null
  return {
    source : __user ? 'users' : 'unused_keys',
    user   : __user,
    unused : __unused,
    script : __script,
    project: __project,
  }

}

/**
 * @description get the active release matching one installer build and cipher hash.
 * @param {string} script_id script UUID
 * @param {string} build_id release build id
 * @param {Buffer} cipher_hash encrypted-core SHA-256
 * @returns {Promise<a7mc_release_row | null>} matching active release
 */
export async function a7mc_release_active(
  script_id  : string,
  build_id   : string,
  cipher_hash: Buffer,
): Promise<a7mc_release_row | null> {

  const { data, error } = await get_supabase()
    .from('a7mc_releases')
    .select('*')
    .eq('script_id', script_id)
    .eq('build_id', build_id)
    .eq('cipher_hash', bytea(cipher_hash))
    .eq('status', 'active')
    .is('revoked_at', null)
    .maybeSingle()
  if (error) throw error
  return (data as a7mc_release_row | null) ?? null

}

/**
 * @description require an active script whose project contains no other script.
 * @param {string} script_id dedicated A7MC script UUID
 * @returns {Promise<a7mc_release_target_row | null>} exact dedicated release target
 */
export async function a7mc_release_target(script_id: string): Promise<a7mc_release_target_row | null> {

  const __db = get_supabase()
  const { data: __script_data, error: __script_error } = await __db
    .from('scripts')
    .select('id, project_id, status')
    .eq('id', script_id)
    .maybeSingle()
  if (__script_error) throw __script_error
  const __script = __script_data as Pick<script_row, 'id' | 'project_id' | 'status'> | null
  if (!__script || __script.status !== 'active') return null

  const { data: __siblings, error: __siblings_error } = await __db
    .from('scripts')
    .select('id')
    .eq('project_id', __script.project_id)
    .limit(2)
  if (__siblings_error) throw __siblings_error
  if (!Array.isArray(__siblings) || __siblings.length !== 1 || __siblings[0]?.id !== script_id) return null
  return { project_id: __script.project_id, script_id }

}

/**
 * @description transactionally register one encrypted-core release in staged state.
 * @param {Record<string, unknown>} input validated public manifest and sealed DEK fields
 * @returns {Promise<a7mc_release_register_row | null>} registration decision
 */
export async function a7mc_register_staged_release(input: {
  release_id        : string
  script_id         : string
  build_id          : string
  cipher_hash       : Buffer
  plain_hash        : Buffer
  core_nonce        : Buffer
  core_tag          : Buffer
  ciphertext_size   : number
  kek_kid           : string
  import_request_id : string
  dek_commitment    : Buffer
  sealed_dek        : Buffer
  sealed_dek_iv     : Buffer
  sealed_dek_tag    : Buffer
  client_version    : string
  min_client_version: string
}): Promise<a7mc_release_register_row | null> {

  const { data, error } = await get_supabase().rpc('a7mc_register_staged_release', {
    p_release_id         : input.release_id,
    p_script_id          : input.script_id,
    p_build_id           : input.build_id,
    p_cipher_hash        : bytea(input.cipher_hash),
    p_plain_hash         : bytea(input.plain_hash),
    p_core_nonce         : bytea(input.core_nonce),
    p_core_tag           : bytea(input.core_tag),
    p_ciphertext_size    : input.ciphertext_size,
    p_kek_kid            : input.kek_kid,
    p_import_request_id  : input.import_request_id,
    p_dek_commitment     : bytea(input.dek_commitment),
    p_sealed_dek         : bytea(input.sealed_dek),
    p_sealed_dek_iv      : bytea(input.sealed_dek_iv),
    p_sealed_dek_tag     : bytea(input.sealed_dek_tag),
    p_client_version     : input.client_version,
    p_min_client_version : input.min_client_version,
  })
  if (error) throw new Error('A7MC staged release registration failed')
  return first_row<a7mc_release_register_row>(data)

}

/**
 * @description get an A7MC session by UUID.
 * @param {string} session_id session UUID
 * @returns {Promise<a7mc_session_row | null>} session row
 */
export async function a7mc_session_by_id(session_id: string): Promise<a7mc_session_row | null> {

  const { data, error } = await get_supabase()
    .from('a7mc_sessions')
    .select('*')
    .eq('id', session_id)
    .maybeSingle()
  if (error) throw error
  return (data as a7mc_session_row | null) ?? null

}

/**
 * @description resolve an exact unexpired database response receipt by operation and request hash.
 * @param {'init'|'start'|'refresh'} op operation receipt namespace
 * @param {Buffer} request_hash canonical request transcript hash
 * @returns {Promise<a7mc_session_row | null>} receipt owner session
 */
export async function a7mc_session_by_receipt(
  op          : 'init' | 'start' | 'refresh',
  request_hash: Buffer,
): Promise<a7mc_session_row | null> {

  const { data, error } = await get_supabase()
    .from('a7mc_sessions')
    .select('*')
    .eq('receipt_op', op)
    .eq('receipt_request_hash', bytea(request_hash))
    .gt('receipt_expires_at', new Date().toISOString())
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return (data as a7mc_session_row | null) ?? null

}

/**
 * @description get the current live device for a user.
 * @param {string} user_id user UUID
 * @returns {Promise<a7mc_device_row | null>} live device
 */
export async function a7mc_devices_live(user_id: string, script_id: string): Promise<a7mc_device_row[]> {

  const { data, error } = await get_supabase()
    .from('a7mc_devices')
    .select('*')
    .eq('user_id', user_id)
    .eq('script_id', script_id)
    .is('revoked_at', null)
    .order('generation', { ascending: false })
    .limit(2)
  if (error) throw error
  return (data as a7mc_device_row[] | null) ?? []

}

/**
 * @description get the next generation reserved by the latest device row for one entitlement.
 * @param {string} user_id user UUID
 * @param {string} script_id script UUID
 * @returns {Promise<number>} positive generation
 */
export async function a7mc_device_generation(user_id: string, script_id: string): Promise<number> {

  const { data, error } = await get_supabase()
    .from('a7mc_devices')
    .select('generation')
    .eq('user_id', user_id)
    .eq('script_id', script_id)
    .order('generation', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  const __generation = (data as { generation?: number } | null)?.generation
  return typeof __generation === 'number' && Number.isSafeInteger(__generation) && __generation > 0
    ? __generation
    : 1

}

/**
 * @description get active and next public server signing metadata.
 * @returns {Promise<a7mc_signing_key_row[]>} rotation set
 */
export async function a7mc_signing_keys(): Promise<a7mc_signing_key_row[]> {

  const { data, error } = await get_supabase()
    .from('a7mc_signing_keys')
    .select('*')
    .in('state', ['active', 'staged'])
  if (error) throw error
  return (data as a7mc_signing_key_row[] | null) ?? []

}

/**
 * @description atomically create a pre-auth session after repeating entitlement checks in Postgres.
 * @param {Record<string, unknown>} input validated RPC fields
 * @returns {Promise<a7mc_transition_row | null>} transition decision
 */
export async function a7mc_init_session(input: {
  session_id           : string
  user_id              : string | null
  project_id           : string
  script_id            : string
  release_id           : string
  entitlement_source   : 'users' | 'unused_keys'
  license              : string
  challenge            : Buffer
  sealed_pre_secret    : Buffer
  sealed_pre_secret_iv : Buffer
  sealed_pre_secret_tag: Buffer
  sealed_license       : Buffer
  sealed_license_iv    : Buffer
  sealed_license_tag   : Buffer
  claimed_sign_spki    : Buffer
  claimed_wrap_spki    : Buffer
  client_version       : string
  build_id             : string
  cipher_hash          : Buffer
  expires_at           : string
  receipt_request_hash : Buffer
  receipt_response     : Buffer
  receipt_status       : number
  receipt_expires_at   : string
}): Promise<a7mc_transition_row | null> {

  const { data, error } = await get_supabase().rpc('a7mc_init_session', {
    p_session_id           : input.session_id,
    p_user_id              : input.user_id,
    p_project_id           : input.project_id,
    p_script_id            : input.script_id,
    p_release_id           : input.release_id,
    p_entitlement_source   : input.entitlement_source,
    p_license              : input.license,
    p_challenge            : bytea(input.challenge),
    p_sealed_pre_secret    : bytea(input.sealed_pre_secret),
    p_sealed_pre_secret_iv : bytea(input.sealed_pre_secret_iv),
    p_sealed_pre_secret_tag: bytea(input.sealed_pre_secret_tag),
    p_sealed_license       : bytea(input.sealed_license),
    p_sealed_license_iv    : bytea(input.sealed_license_iv),
    p_sealed_license_tag   : bytea(input.sealed_license_tag),
    p_claimed_sign_spki    : bytea(input.claimed_sign_spki),
    p_claimed_wrap_spki    : bytea(input.claimed_wrap_spki),
    p_client_version       : input.client_version,
    p_build_id             : input.build_id,
    p_cipher_hash          : bytea(input.cipher_hash),
    p_expires_at           : input.expires_at,
    p_receipt_request_hash : bytea(input.receipt_request_hash),
    p_receipt_response     : bytea(input.receipt_response),
    p_receipt_status       : input.receipt_status,
    p_receipt_expires_at   : input.receipt_expires_at,
  })
  if (error) throw error
  return first_row<a7mc_transition_row>(data)

}

/**
 * @description atomically bind a device and activate exactly one session for the entitlement.
 * @param {Record<string, unknown>} input validated RPC fields
 * @returns {Promise<a7mc_transition_row | null>} transition decision
 */
export async function a7mc_activate_session(input: {
  session_id            : string
  device_id             : string
  license               : string
  generation            : string
  sign_spki             : Buffer
  wrap_spki             : Buffer
  sign_thumbprint       : Buffer
  wrap_thumbprint       : Buffer
  sealed_session_secret : Buffer
  sealed_session_iv     : Buffer
  sealed_session_tag    : Buffer
  lease_hash            : Buffer
  lease_expires_at      : string
  request_hash          : Buffer
  response_bytes        : Buffer
  response_status       : number
  receipt_expires_at    : string
}): Promise<a7mc_transition_row | null> {

  const { data, error } = await get_supabase().rpc('a7mc_activate_session', {
    p_session_id            : input.session_id,
    p_device_id             : input.device_id,
    p_license               : input.license,
    p_generation            : input.generation,
    p_sign_spki             : bytea(input.sign_spki),
    p_wrap_spki             : bytea(input.wrap_spki),
    p_sign_thumbprint       : bytea(input.sign_thumbprint),
    p_wrap_thumbprint       : bytea(input.wrap_thumbprint),
    p_sealed_session_secret : bytea(input.sealed_session_secret),
    p_sealed_session_iv     : bytea(input.sealed_session_iv),
    p_sealed_session_tag    : bytea(input.sealed_session_tag),
    p_lease_hash            : bytea(input.lease_hash),
    p_lease_expires_at      : input.lease_expires_at,
    p_request_hash          : bytea(input.request_hash),
    p_response_bytes        : bytea(input.response_bytes),
    p_response_status       : input.response_status,
    p_receipt_expires_at    : input.receipt_expires_at,
  })
  if (error) throw error
  return first_row<a7mc_transition_row>(data)

}

/**
 * @description atomically refresh a session sequence and lease after current-state checks.
 * @param {Record<string, unknown>} input validated RPC fields
 * @returns {Promise<a7mc_transition_row | null>} transition decision
 */
export async function a7mc_refresh_session(input: {
  session_id      : string
  device_id       : string
  generation      : string
  sequence        : string
  prior_lease_hash: Buffer
  lease_hash      : Buffer
  lease_expires_at: string
  request_hash    : Buffer
  response_bytes  : Buffer
  response_status : number
  receipt_expires_at: string
}): Promise<a7mc_transition_row | null> {

  const { data, error } = await get_supabase().rpc('a7mc_refresh_session', {
    p_session_id      : input.session_id,
    p_device_id       : input.device_id,
    p_generation      : input.generation,
    p_sequence        : input.sequence,
    p_prior_lease_hash: bytea(input.prior_lease_hash),
    p_lease_hash      : bytea(input.lease_hash),
    p_lease_expires_at: input.lease_expires_at,
    p_request_hash    : bytea(input.request_hash),
    p_response_bytes  : bytea(input.response_bytes),
    p_response_status : input.response_status,
    p_receipt_expires_at: input.receipt_expires_at,
  })
  if (error) throw error
  return first_row<a7mc_transition_row>(data)

}

/**
 * @description revoke the current A7MC device and all ext sessions without touching Lua HWID state.
 * @param {string} user_id user UUID
 * @param {string} project_id project UUID
 * @returns {Promise<{ reset: boolean; revoked_sessions: string; generation: string | null } | null>} reset result
 */
export async function a7mc_reset_device(
  user_id   : string,
  project_id: string,
  script_id : string,
  actor_id  : string,
  reason    : string,
): Promise<{ reset: boolean; revoked_sessions: string; generation: string | null } | null> {

  const { data, error } = await get_supabase().rpc('a7mc_reset_device', {
    p_user_id   : user_id,
    p_project_id: project_id,
    p_script_id : script_id,
    p_actor_id  : actor_id,
    p_reason    : reason,
  })
  if (error) throw error
  return first_row(data)

}
