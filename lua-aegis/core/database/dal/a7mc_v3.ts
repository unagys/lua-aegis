import { get_supabase } from '@core/database/supabase'
import type * as a7mc from '@core/database/dal/a7mc'
import type {
  a7mc_auth_release_row,
  a7mc_client_release_row,
  a7mc_release_row,
  a7mc_v3_release_row,
  a7mc_v3_session_row,
  a7mc_v3_transition_row,
} from '@/models/db'

export type a7mc_v3_init_input = Omit<Parameters<typeof a7mc.a7mc_init_session>[0], 'release_id' | 'build_id' | 'cipher_hash'> & {
  auth_release_id  : string
  auth_build_id    : string
  binding_hash     : Buffer
  purpose          : 'runtime' | 'bootstrapper'
  client_release_id: string
  client_build_id  : string
  hwid_hash        : Buffer
}

export type a7mc_v3_activate_input = Parameters<typeof a7mc.a7mc_activate_session>[0] & { hwid_hash: Buffer }
export type a7mc_v3_refresh_input  = Parameters<typeof a7mc.a7mc_refresh_session>[0]

function bytea(value: Buffer): string {

  return `\\x${value.toString('hex')}`

}

function first_row<T>(value: unknown): T | null {

  return Array.isArray(value) && value.length > 0 ? value[0] as T : null

}

function rpc_input(input: object): Record<string, unknown> {

  return Object.fromEntries(Object.entries(input).map(([key, value]) => [
    `p_${key}`, Buffer.isBuffer(value) ? bytea(value) : value,
  ]))

}

/**
 * @description resolve registered auth and client identities; every mutation repeats these checks under locks.
 * @param {string} script_id dedicated script UUID
 * @param {string} auth_build_id auth build identity
 * @param {Buffer} binding_hash auth binding SHA-256
 * @param {'runtime'|'bootstrapper'} purpose authentication purpose
 * @param {string} client_release_id registered client UUID
 * @param {string} client_build_id registered client build
 * @returns {Promise<a7mc_v3_release_row | null>} eligible identity snapshot
 */
export async function a7mc_v3_release_active(
  script_id        : string,
  auth_build_id    : string,
  binding_hash     : Buffer,
  purpose          : 'runtime' | 'bootstrapper',
  client_release_id: string,
  client_build_id  : string,
): Promise<a7mc_v3_release_row | null> {

  const __db = get_supabase()
  const { data: __auth_data, error: __auth_error } = await __db.from('a7mc_auth_releases').select('*')
    .eq('script_id', script_id).eq('build_id', auth_build_id).eq('binding_hash', bytea(binding_hash))
    .eq('purpose', purpose).eq('status', 'active').is('revoked_at', null).maybeSingle()
  if (__auth_error) throw __auth_error
  const __auth = __auth_data as a7mc_auth_release_row | null
  if (!__auth) return null
  const { data: __client_data, error: __client_error } = await __db.from('a7mc_client_releases').select('*')
    .eq('id', client_release_id).eq('script_id', script_id).eq('auth_release_id', __auth.id)
    .eq('build_id', client_build_id).eq('status', 'active').is('revoked_at', null).maybeSingle()
  if (__client_error) throw __client_error
  const __client = __client_data as a7mc_client_release_row | null
  if (!__client) return null
  if (purpose === 'bootstrapper') return __auth.core_release_id === null
    ? { auth_release: __auth, client_release: __client, core_release: null } : null
  if (__auth.core_release_id !== __auth.id) return null
  const { data: __core_data, error: __core_error } = await __db.from('a7mc_releases').select('*')
    .eq('id', __auth.core_release_id).eq('script_id', script_id).eq('build_id', auth_build_id)
    .eq('cipher_hash', bytea(binding_hash)).eq('status', 'active').is('revoked_at', null).maybeSingle()
  if (__core_error) throw __core_error
  const __core = __core_data as a7mc_release_row | null
  return __core ? { auth_release: __auth, client_release: __client, core_release: __core } : null

}

/**
 * @description read a body-v3 session; eligibility is checked again in the transition transaction.
 * @param {string} session_id session UUID
 * @returns {Promise<a7mc_v3_session_row | null>} v3 session snapshot
 */
export async function a7mc_v3_session_by_id(session_id: string): Promise<a7mc_v3_session_row | null> {

  const { data, error } = await get_supabase().from('a7mc_sessions').select('*')
    .eq('id', session_id).eq('auth_body_version', 3).maybeSingle()
  if (error) throw error
  return data as a7mc_v3_session_row | null

}

/**
 * @description retrieve the original receipt only after current entitlement, registry and device checks.
 * @param {'init'|'start'|'refresh'} op receipt operation
 * @param {Buffer} request_hash canonical request hash
 * @returns {Promise<a7mc_v3_session_row | null>} eligible receipt owner
 */
export async function a7mc_v3_session_by_receipt(
  op: 'init' | 'start' | 'refresh', request_hash: Buffer,
): Promise<a7mc_v3_session_row | null> {

  const { data, error } = await get_supabase().rpc('a7mc_v3_receipt', {
    p_op: op, p_request_hash: bytea(request_hash),
  })
  if (error) throw error
  return first_row<a7mc_v3_session_row>(data)

}

/**
 * @description atomically create a v3 pre-auth session using trusted release identities.
 * @param {a7mc_v3_init_input} input validated session and receipt fields
 * @returns {Promise<a7mc_v3_transition_row | null>} transition decision
 */
export async function a7mc_v3_init_session(input: a7mc_v3_init_input): Promise<a7mc_v3_transition_row | null> {

  const { data, error } = await get_supabase().rpc('a7mc_v3_init_session', rpc_input(input))
  if (error) throw error
  return first_row<a7mc_v3_transition_row>(data)

}

/**
 * @description bind the proved key pair and claimed hardware hash and activate one session per purpose.
 * @param {a7mc_v3_activate_input} input proved device and signed lease fields
 * @returns {Promise<a7mc_v3_transition_row | null>} transition decision or exact receipt
 */
export async function a7mc_v3_activate_session(input: a7mc_v3_activate_input): Promise<a7mc_v3_transition_row | null> {

  const { data, error } = await get_supabase().rpc('a7mc_v3_activate_session', rpc_input(input))
  if (error) throw error
  return first_row<a7mc_v3_transition_row>(data)

}

/**
 * @description advance a v3 lease after locked authorization and exact sequence checks.
 * @param {a7mc_v3_refresh_input} input signed next lease and previous lease hash
 * @returns {Promise<a7mc_v3_transition_row | null>} transition decision or exact receipt
 */
export async function a7mc_v3_refresh_session(input: a7mc_v3_refresh_input): Promise<a7mc_v3_transition_row | null> {

  const { data, error } = await get_supabase().rpc('a7mc_v3_refresh_session', rpc_input(input))
  if (error) throw error
  return first_row<a7mc_v3_transition_row>(data)

}
