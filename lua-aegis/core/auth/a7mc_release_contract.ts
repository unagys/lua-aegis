import { createHash } from 'node:crypto'
import { a7mc_validate_v3_version } from '@core/crypto/a7mc_protocol'
import * as manifest from '@core/crypto/a7mc_update_manifest'

export type a7mc_update_purpose = 'app' | 'bootstrapper'
export type a7mc_artifact_kind = 'app_exe' | 'app_core' | 'bootstrapper_exe'

export interface a7mc_reserve_request {
  schema: 'a7mc-update-reserve/1'
  purpose: a7mc_update_purpose
  script_id: string
  semver: string
  version_label: string
  build_id: string
  core_build_id_or_empty: string
  source_sha: string
  min_bootstrap_semver: string
  publisher_policy: 'free'
  runtime_auth_release_id_or_empty: ''
  runtime_auth_build_id_or_empty: string
}

export interface a7mc_upload_request {
  schema: 'a7mc-update-upload/1'
  release_id: string
  artifact_id: string
  kind: a7mc_artifact_kind
  size_dec: string
  sha256_b64url: string
  signer_spki_b64url_or_empty: ''
}

export interface a7mc_finalize_request {
  schema: 'a7mc-update-finalize/1'
  release_id: string
  deployment_reservation_id: string
  artifact_grant_ids: string[]
  fallback_deployment_id_or_empty: ''
}

const __uuid_v4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const __sha = /^[0-9a-f]{40}$/
const __build = /^[A-Za-z0-9._-]{1,128}$/
const __size_limits: Record<a7mc_artifact_kind, bigint> = {
  app_exe: 512n * 1024n * 1024n,
  app_core: 16n * 1024n * 1024n,
  bootstrapper_exe: 10n * 1024n * 1024n,
}

function reject(): never {

  throw new Error('Invalid release request')

}

function fields(value: unknown, names: readonly string[]): Record<string, unknown> {

  if (!value || typeof value !== 'object' || Array.isArray(value)) reject()
  const __record = value as Record<string, unknown>
  if (Object.keys(__record).length !== names.length || names.some(name => !Object.hasOwn(__record, name))) reject()
  return __record

}

function text(value: unknown, pattern: RegExp): string {

  if (typeof value !== 'string' || pattern.exec(value)?.[0] !== value) reject()
  return value

}

function semver(value: unknown): string {

  if (typeof value !== 'string') reject()
  a7mc_validate_v3_version(value)
  return value

}

/**
 * @description validate the fixed broker idempotency namespace without allowing path fragments.
 * @param {string} value exact idempotency header
 * @param {'reserve'|'grant'|'finalize'} operation expected mutation
 * @param {string} target purpose or artifact kind
 * @returns {{run_id: string; run_attempt: string}} authenticated run binding to verify against OIDC
 */
export function a7mc_release_idempotency(value: string, operation: 'reserve' | 'grant' | 'finalize', target: string) {

  const __match = /^bimoraa\/a7omic-external:([1-9][0-9]{0,18}):([1-9][0-9]{0,8}):(reserve|grant|finalize):([a-z_]+)$/.exec(value)
  if (!__match || __match[0] !== value || __match[3] !== operation || __match[4] !== target) reject()
  return { run_id: __match[1], run_attempt: __match[2] }

}

/**
 * @description validate the reserve contract and bind every build label to the publishing source and run.
 * @param {unknown} value parsed JSON request
 * @param {string} idempotency exact idempotency header
 * @returns {a7mc_reserve_request} validated request
 */
export function a7mc_parse_release_reserve(value: unknown, idempotency: string): a7mc_reserve_request {

  const __body = fields(value, ['schema', 'purpose', 'script_id', 'semver', 'version_label', 'build_id',
    'core_build_id_or_empty', 'source_sha', 'min_bootstrap_semver', 'publisher_policy',
    'runtime_auth_release_id_or_empty', 'runtime_auth_build_id_or_empty'])
  if (__body.schema !== 'a7mc-update-reserve/1' || (__body.purpose !== 'app' && __body.purpose !== 'bootstrapper')
      || __body.publisher_policy !== 'free' || __body.runtime_auth_release_id_or_empty !== '') reject()
  const __run = a7mc_release_idempotency(idempotency, 'reserve', __body.purpose)
  text(__body.script_id, __uuid_v4)
  const __source = text(__body.source_sha, __sha)
  semver(__body.semver)
  semver(__body.min_bootstrap_semver)
  if (__body.version_label !== `version-${__source.slice(0, 16)}`
      || __body.build_id !== `a7mc-${__body.purpose}-${__source}-${__run.run_id}`) reject()
  text(__body.build_id, __build)
  if (__body.purpose === 'app') {
    text(__body.core_build_id_or_empty, __build)
    if (__body.runtime_auth_build_id_or_empty !== __body.core_build_id_or_empty) reject()
  } else if (__body.core_build_id_or_empty !== '' || __body.runtime_auth_build_id_or_empty !== '') reject()
  return __body as unknown as a7mc_reserve_request

}

/**
 * @description validate a bounded unsigned upload and its deterministic artifact identity.
 * @param {unknown} value parsed JSON request
 * @param {string} idempotency exact idempotency header
 * @returns {a7mc_upload_request} validated upload binding
 */
export function a7mc_parse_release_upload(value: unknown, idempotency: string): a7mc_upload_request {

  const __body = fields(value, ['schema', 'release_id', 'artifact_id', 'kind', 'size_dec', 'sha256_b64url', 'signer_spki_b64url_or_empty'])
  if (__body.schema !== 'a7mc-update-upload/1' || __body.signer_spki_b64url_or_empty !== ''
      || typeof __body.kind !== 'string' || !Object.hasOwn(__size_limits, __body.kind)) reject()
  const __kind = __body.kind as a7mc_artifact_kind
  a7mc_release_idempotency(idempotency, 'grant', __kind)
  const __release_id = text(__body.release_id, __uuid_v4)
  if (__body.artifact_id !== manifest.a7mc_update_artifact_id(__release_id, __kind)) reject()
  const __size = BigInt(text(__body.size_dec, /^[1-9][0-9]{0,9}$/))
  if (__size > __size_limits[__kind] || (__kind === 'bootstrapper_exe' && __size < 1048576n)) reject()
  const __hash = text(__body.sha256_b64url, /^[A-Za-z0-9_-]{43}$/)
  if (Buffer.from(__hash, 'base64url').toString('base64url') !== __hash) reject()
  return __body as unknown as a7mc_upload_request

}

/**
 * @description validate a finalize request without accepting client-selected rollback deployments.
 * @param {unknown} value parsed JSON request
 * @returns {a7mc_finalize_request} validated finalization binding
 */
export function a7mc_parse_release_finalize(value: unknown): a7mc_finalize_request {

  const __body = fields(value, ['schema', 'release_id', 'deployment_reservation_id', 'artifact_grant_ids', 'fallback_deployment_id_or_empty'])
  if (__body.schema !== 'a7mc-update-finalize/1' || __body.fallback_deployment_id_or_empty !== '') reject()
  text(__body.release_id, __uuid_v4)
  text(__body.deployment_reservation_id, __uuid_v4)
  if (!Array.isArray(__body.artifact_grant_ids) || ![1, 2].includes(__body.artifact_grant_ids.length)) reject()
  for (const __id of __body.artifact_grant_ids) text(__id, __uuid_v4)
  if (new Set(__body.artifact_grant_ids).size !== __body.artifact_grant_ids.length) reject()
  return __body as unknown as a7mc_finalize_request

}

/**
 * @description hash only validated fixed-shape data in key order for persistent idempotency receipts.
 * @param {object} value validated request fields
 * @returns {Buffer} canonical request digest
 */
export function a7mc_release_request_hash(value: object): Buffer {

  const __sorted = Object.fromEntries(Object.entries(value).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0))
  return createHash('sha256').update(JSON.stringify(__sorted), 'utf8').digest()

}
