import * as protocol from '@core/crypto/a7mc_protocol'

const __uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const __max_u64 = 18446744073709551615n

export interface a7mc_update_lease_input {
  lease_id: string
  session_id: string
  device_id: string
  generation: bigint
  deployment_id: string
  deployment_sequence: bigint
  release_id: string
  manifest_hash: Buffer
  purpose: 'app' | 'bootstrapper'
  issued_at: bigint
  not_before: bigint
  expires_at: bigint
  max_tickets: bigint
}

function validate(input: a7mc_update_lease_input): void {

  for (const __id of [input.lease_id, input.session_id, input.device_id, input.deployment_id, input.release_id]) {
    if (__uuid.exec(__id)?.[0] !== __id) throw new Error('invalid update lease UUID')
  }
  for (const __number of [input.generation, input.deployment_sequence, input.issued_at, input.not_before, input.expires_at, input.max_tickets]) {
    if (typeof __number !== 'bigint' || __number <= 0n || __number > __max_u64) throw new Error('invalid update lease integer')
  }
  if (!Buffer.isBuffer(input.manifest_hash) || input.manifest_hash.length !== 32) throw new Error('invalid manifest hash')
  if (input.purpose !== 'app' && input.purpose !== 'bootstrapper') throw new Error('invalid update purpose')
  if (input.max_tickets > (input.purpose === 'app' ? 8n : 4n)) throw new Error('invalid update ticket cap')
  if (input.not_before < input.issued_at || input.expires_at <= input.not_before || input.expires_at - input.issued_at > 120n) throw new Error('invalid update lease lifetime')

}

/**
 * @description encode a short-lived update authorization with no unverified fallback deployment.
 * @param {a7mc_update_lease_input} input committed deployment and session identity
 * @returns {Buffer} exact canonical JSON bytes
 */
export function a7mc_encode_update_lease(input: a7mc_update_lease_input): Buffer {

  validate(input)
  return Buffer.from(JSON.stringify([1, 'a7mc-update-lease/2', input.lease_id, input.session_id, input.device_id,
    String(input.generation), input.deployment_id, String(input.deployment_sequence), input.release_id,
    protocol.a7mc_b64url(input.manifest_hash), '', '', '', '', String(input.issued_at), String(input.not_before),
    String(input.expires_at), String(input.max_tickets)]))

}

/**
 * @description produce the typed length-prefixed transcript verified by the desktop update verifier.
 * @param {a7mc_update_lease_input} input committed deployment and session identity
 * @returns {Buffer} Ed25519 signing transcript
 */
export function a7mc_update_lease_transcript(input: a7mc_update_lease_input): Buffer {

  validate(input)
  return protocol.a7mc_lp([
    Buffer.from('A7MC-UPDATE-LEASE-V2'), protocol.a7mc_uuid_bytes(input.lease_id), protocol.a7mc_uuid_bytes(input.session_id),
    protocol.a7mc_uuid_bytes(input.device_id), protocol.a7mc_u64be(input.generation), protocol.a7mc_uuid_bytes(input.deployment_id),
    protocol.a7mc_u64be(input.deployment_sequence), protocol.a7mc_uuid_bytes(input.release_id), input.manifest_hash,
    Buffer.alloc(0), Buffer.alloc(0), Buffer.alloc(0), Buffer.alloc(0), protocol.a7mc_u64be(input.issued_at),
    protocol.a7mc_u64be(input.not_before), protocol.a7mc_u64be(input.expires_at), protocol.a7mc_u64be(input.max_tickets),
  ])

}
