import { get_supabase } from '@core/database/supabase'
import type {
  a7mc_update_commit_input,
  a7mc_update_finalize_input,
  a7mc_update_grant_input,
  a7mc_update_operation,
  a7mc_update_reservation_row,
  a7mc_update_reserve_request,
  a7mc_update_result,
} from '@/models/db/a7mc_update.models'

function bytea(value: Buffer): string {

  return `\\x${value.toString('hex')}`

}

function operation(input: a7mc_update_operation): Record<string, unknown> {

  return {
    p_principal: input.principal,
    p_key      : input.idempotency_key,
    p_hash     : bytea(input.request_hash),
  }

}

async function rpc(name: string, input: Record<string, unknown>): Promise<a7mc_update_result> {

  const { data, error } = await get_supabase().rpc(name, input)
  if (error) throw error
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.decision !== 'string') {
    throw new Error('Invalid A7MC update transaction result')
  }
  return data as a7mc_update_result

}

/**
 * @description load a reservation for OIDC run provenance without accepting its claimed identity.
 * @param {string} release_id reserved release UUID
 * @returns {Promise<a7mc_update_reservation_row | null>} stored immutable identity
 */
export async function a7mc_update_reservation(release_id: string): Promise<a7mc_update_reservation_row | null> {

  const { data, error } = await get_supabase().from('a7mc_update_reservations').select('*').eq('release_id', release_id).maybeSingle()
  if (error) throw error
  return data as a7mc_update_reservation_row | null

}

/**
 * @description reserve server-generated release identities under verified workflow provenance.
 * @param {a7mc_update_operation & { request: a7mc_update_reserve_request }} input authenticated operation
 * @returns {Promise<a7mc_update_result>} immutable reservation or exact retry receipt
 */
export async function a7mc_update_reserve(input: a7mc_update_operation & { request: a7mc_update_reserve_request }): Promise<a7mc_update_result> {

  return rpc('a7mc_update_reserve', { ...operation(input), p_request: input.request })

}

/**
 * @description persist a short-lived immutable upload grant and its original response.
 * @param {a7mc_update_grant_input} input authenticated artifact grant
 * @returns {Promise<a7mc_update_result>} saved grant or original receipt
 */
export async function a7mc_update_grant(input: a7mc_update_grant_input): Promise<a7mc_update_result> {

  return rpc('a7mc_update_grant', { ...operation(input), p_release_id: input.release_id,
    p_grant_id: input.grant_id, p_artifact_id: input.artifact_id, p_kind: input.kind, p_size: input.size,
    p_sha256: bytea(input.sha256), p_expires_at: input.expires_at, p_receipt: input.receipt })

}

/**
 * @description allocate a stable purpose sequence before signing outside the database transaction.
 * @param {a7mc_update_finalize_input} input exact authenticated finalize request
 * @returns {Promise<a7mc_update_result>} stable deployment and grants for verification
 */
export async function a7mc_update_finalize_prepare(input: a7mc_update_finalize_input): Promise<a7mc_update_result> {

  return rpc('a7mc_update_finalize_prepare', { ...operation(input), p_release_id: input.release_id,
    p_reservation_id: input.deployment_reservation_id, p_grant_ids: input.artifact_grant_ids })

}

/**
 * @description publish verified immutable objects and signed evidence as an owner canary atomically.
 * @param {a7mc_update_commit_input} input verified artifacts and signed manifest evidence
 * @returns {Promise<a7mc_update_result>} original finalize receipt
 */
export async function a7mc_update_finalize_commit(input: a7mc_update_commit_input): Promise<a7mc_update_result> {

  return rpc('a7mc_update_finalize_commit', { ...operation(input), p_release_id: input.release_id,
    p_reservation_id: input.deployment_reservation_id, p_grant_ids: input.artifact_grant_ids,
    p_artifacts: input.artifacts.map(value => ({ ...value, sha256: bytea(value.sha256) })),
    p_manifest_raw: bytea(input.manifest_raw), p_manifest_hash: bytea(input.manifest_hash),
    p_manifest_kid: input.manifest_kid, p_manifest_sig: bytea(input.manifest_sig),
    p_delegation_raw: bytea(input.delegation_raw), p_root_kid: input.delegation_root_kid,
    p_root_sig: bytea(input.delegation_root_sig), p_receipt: input.receipt })

}
