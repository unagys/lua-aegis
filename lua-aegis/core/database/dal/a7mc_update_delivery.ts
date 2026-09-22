import { get_supabase } from '@core/database/supabase'
import type { a7mc_update_artifact_row, a7mc_update_deployment_row } from '@/models/db/a7mc_update.models'

export type a7mc_delivery_deployment = a7mc_update_deployment_row & { min_bootstrap_semver:string; semver:string }
export interface a7mc_delivery_result {
  decision:string
  response_bytes?:string
  deployments?:a7mc_delivery_deployment[]
  artifact?:a7mc_update_artifact_row
}

/**
 * @description Run one service-only delivery transaction with binary parameters encoded for PostgreSQL.
 * @param name Fixed allowlisted delivery RPC name.
 * @param input Controller-validated transaction fields.
 * @returns Locked authorization decision and optional receipt or artifact.
 */
export async function a7mc_delivery_rpc(
  name:'a7mc_update_candidates'|'a7mc_update_delivery_receipt'|'a7mc_update_delivery_commit'|'a7mc_update_download_claim',
  input:Record<string,unknown>,
):Promise<a7mc_delivery_result> {

  const __params=Object.fromEntries(Object.entries(input).map(([key,value])=>[`p_${key}`,Buffer.isBuffer(value)?`\\x${value.toString('hex')}`:value]))
  const {data,error}=await get_supabase().rpc(name,__params)
  if(error)throw error
  if(!data||typeof data!=='object'||Array.isArray(data)||typeof data.decision!=='string')throw new Error('Invalid update transaction')
  return data as a7mc_delivery_result

}

/**
 * @description Read a session-bound update lease only to cap proposed ticket expiry; commit repeats authorization.
 * @param session_id Authenticated session UUID.
 * @param lease_id Requested update lease UUID.
 * @returns Expiry of the matching lease, or no lease.
 */
export async function a7mc_delivery_lease(session_id:string,lease_id:string):Promise<{expires_at:string}|null> {

  const {data,error}=await get_supabase().from('a7mc_update_leases').select('expires_at').eq('id',lease_id).eq('session_id',session_id).maybeSingle()
  if(error)throw error
  return data

}
