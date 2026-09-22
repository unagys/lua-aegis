import * as protocol from '@core/crypto/a7mc_protocol'
import { a7mc_v3_version_allowed } from '@core/auth/a7mc_contract'

const __uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const __artifact_uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const __decimal = /^(0|[1-9][0-9]*)$/
const __token = /^[a-z0-9_]{1,64}$/
const __max_u64 = 18446744073709551615n

export interface a7mc_update_state {
  running_deployment_id: string
  running_sequence: string
  highest_sequence: string
  running_release_id: string
  failed_deployment_id: string
  failed_release_id: string
}

export type a7mc_update_request =
  | { op: 'update_resolve'; bootstrapper_semver: string; app: a7mc_update_state; bootstrapper: a7mc_update_state; prior_lease_hash: Buffer }
  | { op: 'update_ticket'; update_lease_id: string; artifact_id: string; offset: string; prior_lease_hash: Buffer }
  | { op: 'update_download'; ticket: Buffer; artifact_id: string; offset: string }
  | { op: 'update_telemetry'; event_id: string; attempt_id: string; event_name: string; deployment_id: string; release_id: string; error_code: string; bytes: string; duration_ms: string; prior_lease_hash: Buffer }

function exact(value: unknown, pattern: RegExp): string {

  if (typeof value !== 'string' || pattern.exec(value)?.[0] !== value) throw new Error('invalid update field')
  return value

}

function decimal(value: unknown): string {

  const __value = exact(value, __decimal)
  if (__value.length > 20 || BigInt(__value) > __max_u64) throw new Error('invalid update integer')
  return __value

}

function digest(value: unknown): Buffer {

  if (typeof value !== 'string') throw new Error('invalid update digest')
  const __decoded = Buffer.from(value, 'base64url')
  if (__decoded.length !== 32 || __decoded.toString('base64url') !== value) throw new Error('invalid update digest')
  return __decoded

}

function state(value: unknown): a7mc_update_state {

  if (!Array.isArray(value) || value.length !== 6) throw new Error('invalid update state')
  for (const __index of [0, 3, 4, 5]) if (value[__index] !== '') exact(value[__index], __uuid)
  const __running = decimal(value[1])
  const __highest = decimal(value[2])
  if ((value[0] === '') !== (value[3] === '') || (value[0] === '') !== (__running === '0')
      || (value[4] === '') !== (value[5] === '') || BigInt(__highest) < BigInt(__running)) throw new Error('invalid update state')
  return { running_deployment_id: value[0], running_sequence: __running, highest_sequence: __highest,
    running_release_id: value[3], failed_deployment_id: value[4], failed_release_id: value[5] }

}

/**
 * @description parse the exact canonical update body after the session frame is authenticated.
 * @param {a7mc_update_request['op']} op required update operation
 * @param {string} encoded canonical base64url body
 * @returns {a7mc_update_request} validated redacted request fields
 */
export function a7mc_parse_update_body(op: a7mc_update_request['op'], encoded: string): a7mc_update_request {

  const __body = protocol.a7mc_parse_body(encoded)
  if (!Array.isArray(__body)) throw new Error('invalid update body')
  if (op === 'update_resolve') {
    if (__body.length !== 8 || __body[0] !== 2 || __body[1] !== 'stable' || __body[2] !== 'windows' || __body[3] !== 'x86_64') throw new Error('invalid resolve body')
    if (typeof __body[4] !== 'string') throw new Error('invalid bootstrapper version')
    protocol.a7mc_validate_v3_version(__body[4])
    return { op, bootstrapper_semver: __body[4], app: state(__body[5]), bootstrapper: state(__body[6]), prior_lease_hash: digest(__body[7]) }
  }
  if (__body[0] !== 1) throw new Error('invalid update body version')
  if (op === 'update_ticket') {
    if (__body.length !== 5) throw new Error('invalid ticket body')
    return { op, update_lease_id: exact(__body[1], __uuid), artifact_id: exact(__body[2], __artifact_uuid),
      offset: decimal(__body[3]), prior_lease_hash: digest(__body[4]) }
  }
  if (op === 'update_download') {
    if (__body.length !== 4) throw new Error('invalid download body')
    return { op, ticket: digest(__body[1]), artifact_id: exact(__body[2], __artifact_uuid), offset: decimal(__body[3]) }
  }
  if (__body.length !== 10) throw new Error('invalid telemetry body')
  return { op, event_id: exact(__body[1], __uuid), attempt_id: exact(__body[2], __uuid), event_name: exact(__body[3], __token),
    deployment_id: exact(__body[4], __uuid), release_id: exact(__body[5], __uuid),
    error_code: __body[6] === '' ? '' : exact(__body[6], __token), bytes: decimal(__body[7]), duration_ms: decimal(__body[8]),
    prior_lease_hash: digest(__body[9]) }

}

/**
 * @description Pick a compatible signed deployment without crossing a purpose's rollback watermark.
 * @param request Validated resolve request.
 * @param deployments Authorized latest deployments from the transaction snapshot.
 * @returns Bootstrapper-first eligible candidate, or no update.
 */
export function a7mc_select_update<T extends { id:string; release_id:string; purpose:'app'|'bootstrapper'; sequence:string; min_bootstrap_semver:string }>(
  request:Extract<a7mc_update_request,{op:'update_resolve'}>,deployments:readonly T[],
):T|null {

  for(const purpose of ['bootstrapper','app'] as const) {
    const current=request[purpose]
    for(const candidate of deployments.filter(value=>value.purpose===purpose)) {
      const sequence=BigInt(candidate.sequence)
      if(sequence<BigInt(current.highest_sequence)||sequence<=0n
        ||candidate.id===current.failed_deployment_id||candidate.release_id===current.failed_release_id)continue
      if(candidate.id===current.running_deployment_id&&candidate.release_id===current.running_release_id
        &&candidate.sequence===current.running_sequence)continue
      if(!a7mc_v3_version_allowed(request.bootstrapper_semver,candidate.min_bootstrap_semver))continue
      return candidate
    }
  }
  return null

}
