import * as crypto   from 'node:crypto'
import * as protocol from '@core/crypto/a7mc_protocol'

const __u64_max       = (1n << 64n) - 1n
const __uuid_v4       = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const __ed25519_spki  = Buffer.from('302a300506032b6570032100', 'hex')
const __repo          = 'bimoraa/a7omic-external'
const __workflow      = '.github/workflows/a7mc_update_release.yml'
const __artifact_max  = { app_exe: 512n * 1024n * 1024n, app_core: 16n * 1024n * 1024n, bootstrapper_exe: 10n * 1024n * 1024n }

export type a7mc_update_purpose = 'app' | 'bootstrapper'
export type a7mc_update_artifact_kind = keyof typeof __artifact_max

export interface a7mc_update_artifact {
  artifact_id: string
  kind       : a7mc_update_artifact_kind
  size       : bigint
  sha256     : Buffer
}

export interface a7mc_update_certificate {
  raw      : Buffer
  root_kid : string
  signature: Buffer
}

export interface a7mc_update_manifest_input {
  purpose                : a7mc_update_purpose
  release_id             : string
  semver                 : string
  source_sha             : string
  run_id                 : string
  min_bootstrap_semver   : string
  created_at_s           : bigint
  core_build_id          ?: string
  runtime_auth_release_id?: string
  runtime_auth_build_id  ?: string
  artifacts              : readonly a7mc_update_artifact[]
}

export interface a7mc_update_delegation_input {
  purpose         : a7mc_update_purpose
  leaf_spki       : Buffer
  minimum_sequence: bigint
  maximum_sequence: bigint
  issued_at_s     : bigint
  not_before_s    : bigint
  expires_at_s    : bigint
}

function fail(): never {

  throw new Error('Invalid A7MC update signing contract')

}

function positive(value: bigint): bigint {

  if (typeof value !== 'bigint' || value <= 0n || value > __u64_max) fail()
  return value

}

function decimal(value: unknown): bigint {

  if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value) || value.endsWith('\n') || value.length > 20) fail()
  return positive(BigInt(value))

}

function uuid(value: string): Buffer {

  if (typeof value !== 'string' || value.length !== 36 || !__uuid_v4.test(value)) fail()
  return Buffer.from(value.replaceAll('-', ''), 'hex')

}

function digest(value: Buffer): Buffer {

  if (!Buffer.isBuffer(value) || value.length !== 32) fail()
  return value

}

function public_key(spki: Buffer): crypto.KeyObject {

  if (!Buffer.isBuffer(spki) || spki.length !== 44 || !spki.subarray(0, 12).equals(__ed25519_spki)) fail()
  const __key = crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' })
  if (__key.asymmetricKeyType !== 'ed25519' || !__key.export({ format: 'der', type: 'spki' }).equals(spki)) fail()
  return __key

}

function purpose(value: a7mc_update_purpose): string {

  if (value === 'app') return 'update_manifest'
  if (value === 'bootstrapper') return 'bootstrapper_manifest'
  return fail()

}

function times(issued: bigint, before: bigint, expires: bigint, maximum: bigint): void {

  positive(issued)
  positive(before)
  positive(expires)
  if (before < issued || expires <= before || expires - issued > maximum) fail()

}

function canonical(raw: Buffer, count: number, maximum: number): unknown[] {

  if (!Buffer.isBuffer(raw) || raw.length === 0 || raw.length > maximum) fail()
  const __value: unknown = JSON.parse(raw.toString('utf8'))
  if (!Array.isArray(__value) || __value.length !== count || !Buffer.from(JSON.stringify(__value)).equals(raw)) fail()
  return __value

}

function base64(value: unknown, length: number): Buffer {

  if (typeof value !== 'string') fail()
  const __decoded = Buffer.from(value, 'base64url')
  if (__decoded.length !== length || __decoded.toString('base64url') !== value) fail()
  return __decoded

}

function build_id(value: unknown): string {

  if (typeof value !== 'string' || value.length < 1 || value.length > 96
      || !/^[A-Za-z0-9_-][A-Za-z0-9._-]*[A-Za-z0-9_-]$/.test(value)) fail()
  return value

}

/**
 * @description Derive the CI contract's UUID v5 artifact identity from a release and kind.
 * @param release_id Canonical UUID v4 release namespace.
 * @param kind Allowlisted artifact role.
 * @returns Canonical UUID v5 artifact identity.
 */
export function a7mc_update_artifact_id(release_id: string, kind: a7mc_update_artifact_kind): string {

  if (!Object.hasOwn(__artifact_max, kind)) fail()
  const __hash = crypto.createHash('sha1').update(uuid(release_id)).update(kind, 'ascii').digest().subarray(0, 16)
  __hash[6] = (__hash[6] & 0x0f) | 0x50
  __hash[8] = (__hash[8] & 0x3f) | 0x80
  const __hex = __hash.toString('hex')
  return `${__hex.slice(0, 8)}-${__hex.slice(8, 12)}-${__hex.slice(12, 16)}-${__hex.slice(16, 20)}-${__hex.slice(20)}`

}

/**
 * @description Validate immutable unsigned artifact metadata before storage or signing.
 * @param release_id Owning release UUID.
 * @param artifact Artifact metadata from the trusted reservation.
 * @returns No value; throws on an identity, size, or hash mismatch.
 */
export function a7mc_validate_update_artifact(release_id: string, artifact: a7mc_update_artifact): void {

  if (artifact.artifact_id !== a7mc_update_artifact_id(release_id, artifact.kind)
      || positive(artifact.size) > __artifact_max[artifact.kind]
      || (artifact.kind === 'bootstrapper_exe' && artifact.size < 1024n * 1024n)) fail()
  digest(artifact.sha256)

}

/**
 * @description Encode an offline-root delegation without loading or handling its private key.
 * @param input Purpose, public leaf identity, sequence bounds, and validity window.
 * @returns Canonical delegation bytes to be signed offline.
 */
export function a7mc_encode_update_delegation(input: a7mc_update_delegation_input): Buffer {

  public_key(input.leaf_spki)
  times(input.issued_at_s, input.not_before_s, input.expires_at_s, 90n * 24n * 60n * 60n)
  if (positive(input.minimum_sequence) > positive(input.maximum_sequence)) fail()
  return Buffer.from(JSON.stringify([
    1, 'a7mc-update-delegation/1', crypto.createHash('sha256').update(input.leaf_spki).digest('base64url'),
    input.leaf_spki.toString('base64url'), __repo, __workflow, 'refs/heads/main', 'stable', purpose(input.purpose),
    input.minimum_sequence.toString(), input.maximum_sequence.toString(), input.issued_at_s.toString(),
    input.not_before_s.toString(), input.expires_at_s.toString(),
  ]))

}

/**
 * @description Verify an offline-root certificate and its exact purpose, sequence, and expiry scope.
 * @param certificate Exact stored delegation and root signature.
 * @param roots Trusted current/next root SPKI pins from server configuration.
 * @param scope Expected purpose, deployment sequence, and server time.
 * @returns Verified public leaf identity and certificate validity window.
 */
export function a7mc_verify_update_delegation(
  certificate: a7mc_update_certificate,
  roots      : readonly Buffer[],
  scope      : { purpose: a7mc_update_purpose; sequence: bigint; now_s: bigint },
): { leaf_key: crypto.KeyObject; leaf_kid: string; not_before_s: bigint; expires_at_s: bigint } {

  positive(scope.sequence)
  positive(scope.now_s)
  if (roots.length < 1 || roots.length > 2) fail()
  const __keys = new Map<string, crypto.KeyObject>()
  for (const __root of roots) {
    const __key = public_key(__root)
    const __kid = crypto.createHash('sha256').update(__root).digest('base64url')
    if (__keys.has(__kid)) fail()
    __keys.set(__kid, __key)
  }
  const __root = __keys.get(certificate.root_kid)
  if (!__root || !protocol.a7mc_server_verify(__root, certificate.raw, certificate.signature)) fail()
  const __fields = canonical(certificate.raw, 14, 16 * 1024)
  const __leaf_spki = base64(__fields[3], 44)
  const __leaf_key = public_key(__leaf_spki)
  const __leaf_kid = crypto.createHash('sha256').update(__leaf_spki).digest('base64url')
  if (__fields[0] !== 1 || __fields[1] !== 'a7mc-update-delegation/1' || __fields[2] !== __leaf_kid
      || __fields[4] !== __repo || __fields[5] !== __workflow || __fields[6] !== 'refs/heads/main'
      || __fields[7] !== 'stable' || __fields[8] !== purpose(scope.purpose)) fail()
  const __minimum = decimal(__fields[9])
  const __maximum = decimal(__fields[10])
  const __issued = decimal(__fields[11])
  const __before = decimal(__fields[12])
  const __expires = decimal(__fields[13])
  times(__issued, __before, __expires, 90n * 24n * 60n * 60n)
  if (__minimum > __maximum || scope.sequence < __minimum || scope.sequence > __maximum
      || scope.now_s < __before || scope.now_s >= __expires) fail()
  return { leaf_key: __leaf_key, leaf_kid: __leaf_kid, not_before_s: __before, expires_at_s: __expires }

}

/**
 * @description Encode the client's exact unsigned app or bootstrapper manifest tuple.
 * @param input Trusted release identity and already verified artifact metadata.
 * @returns Canonical bytes for delegated Ed25519 signing.
 */
export function a7mc_encode_update_manifest(input: a7mc_update_manifest_input): Buffer {

  uuid(input.release_id)
  purpose(input.purpose)
  protocol.a7mc_validate_v3_version(input.semver)
  protocol.a7mc_validate_v3_version(input.min_bootstrap_semver)
  if (input.source_sha.length !== 40 || !/^[0-9a-f]{40}$/.test(input.source_sha)) fail()
  decimal(input.run_id)
  positive(input.created_at_s)
  const __roles: a7mc_update_artifact_kind[] = input.purpose === 'app' ? ['app_exe', 'app_core'] : ['bootstrapper_exe']
  if (input.artifacts.length !== __roles.length) fail()
  const __artifacts = input.artifacts.map((artifact, index) => {
    a7mc_validate_update_artifact(input.release_id, artifact)
    if (artifact.kind !== __roles[index]) fail()
    return [artifact.artifact_id, artifact.kind, artifact.size.toString(), artifact.sha256.toString('base64url'), '']
  })
  const __build = build_id(`a7mc-${input.purpose}-${input.source_sha}-${input.run_id}`)
  const __prefix = [1, input.purpose === 'app' ? 'a7mc-update-manifest/2' : 'a7mc-bootstrapper-manifest/1',
    input.release_id, 'stable', 'windows', 'x86_64', input.semver, `version-${input.source_sha.slice(0, 16)}`, __build]
  if (input.purpose === 'bootstrapper') {
    if (input.core_build_id !== undefined || input.runtime_auth_release_id !== undefined || input.runtime_auth_build_id !== undefined) fail()
    return Buffer.from(JSON.stringify([...__prefix, input.source_sha, input.min_bootstrap_semver,
      'free', input.created_at_s.toString(), __artifacts[0]]))
  }
  const __core_build = build_id(input.core_build_id)
  const __auth_build = build_id(input.runtime_auth_build_id)
  uuid(input.runtime_auth_release_id ?? '')
  if (__core_build !== __auth_build || input.runtime_auth_release_id === input.release_id) fail()
  return Buffer.from(JSON.stringify([...__prefix, __core_build, input.source_sha, input.runtime_auth_release_id,
    __auth_build, input.min_bootstrap_semver, 'free', input.created_at_s.toString(), __artifacts]))

}

/**
 * @description Sign a manifest only when the configured leaf has a valid scoped root delegation.
 * @param input Trusted release and artifact metadata.
 * @param signing Private leaf, offline-root certificate, root pins, and allocated deployment sequence.
 * @returns Exact signed bytes and public evidence for the finalize response.
 */
export function a7mc_sign_update_manifest(
  input  : a7mc_update_manifest_input,
  signing: { private_key: crypto.KeyObject; certificate: a7mc_update_certificate; roots: readonly Buffer[]; sequence: bigint; now_s: bigint },
): { raw: Buffer; sha256: Buffer; kid: string; signature: Buffer; certificate: a7mc_update_certificate } {

  const __delegation = a7mc_verify_update_delegation(signing.certificate, signing.roots, {
    purpose: input.purpose, sequence: signing.sequence, now_s: signing.now_s,
  })
  if (signing.private_key.type !== 'private' || signing.private_key.asymmetricKeyType !== 'ed25519'
      || protocol.a7mc_server_kid(crypto.createPublicKey(signing.private_key)) !== __delegation.leaf_kid
      || input.created_at_s < __delegation.not_before_s || input.created_at_s >= __delegation.expires_at_s
      || input.created_at_s > signing.now_s + 300n) fail()
  const __raw = a7mc_encode_update_manifest(input)
  return { raw: __raw, sha256: crypto.createHash('sha256').update(__raw).digest(), kid: __delegation.leaf_kid,
    signature: protocol.a7mc_server_sign(signing.private_key, __raw),
    certificate: { raw: Buffer.from(signing.certificate.raw), root_kid: signing.certificate.root_kid, signature: Buffer.from(signing.certificate.signature) } }

}
