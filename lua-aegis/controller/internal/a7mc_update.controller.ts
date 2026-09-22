import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import * as contract from '@core/auth/a7mc_release_contract'
import * as config from '@core/auth/a7mc_update_config'
import * as database from '@core/database/dal/a7mc_update'
import * as manifest from '@core/crypto/a7mc_update_manifest'
import { err_response } from '@/models/idx/response.models'
import type { a7mc_update_principal, a7mc_update_result } from '@/models/db/a7mc_update.models'

type operation = 'reserve' | 'upload' | 'finalize'
type dependencies = Omit<ReturnType<typeof config.a7mc_get_update_config>, 'storage'> & {
  database?: typeof database
  storage: Pick<ReturnType<typeof config.a7mc_get_update_config>['storage'], 'grant' | 'finalize'>
}

function reply(value: object, status = 200): NextResponse {

  return NextResponse.json(value, { status, headers: { 'cache-control':'no-store', 'pragma':'no-cache', 'x-content-type-options':'nosniff' } })

}

function denied(status: number): NextResponse {

  return reply(err_response(status === 503 ? 'Release service unavailable' : 'Release request rejected'), status)

}

function result(value: a7mc_update_result): NextResponse {

  if ((value.decision === 'allow' || value.decision === 'receipt') && value.receipt) return reply(value.receipt)
  return denied(value.decision === 'conflict' ? 409 : value.decision === 'expired' ? 410 : 403)

}

async function body(req: NextRequest, op: operation): Promise<unknown> {

  const __url = new URL(req.url)
  if (req.method !== 'POST' || req.headers.get('host') !== 'api.luaegis.net'
      || (req.headers.get('x-forwarded-proto') ?? __url.protocol.slice(0, -1)) !== 'https'
      || (req.headers.has('x-forwarded-host') && req.headers.get('x-forwarded-host') !== 'api.luaegis.net')
      || __url.pathname !== `/api/internal/a7mc/update/${op}` || __url.search !== ''
      || req.headers.has('origin') || req.headers.has('cookie') || req.headers.has('content-encoding')
      || req.headers.get('accept') !== 'application/json'
      || !['application/json','application/json; charset=utf-8'].includes(req.headers.get('content-type') ?? '')
      || !/^Bearer [A-Za-z0-9_.-]{1,16384}$/.test(req.headers.get('authorization') ?? '')
      || (req.headers.get('authorization') ?? '').endsWith('\n') || !req.body) throw new Error('Invalid release request')
  const __reader = req.body.getReader()
  const __chunks: Uint8Array[] = []
  let __size = 0
  let __timer: ReturnType<typeof setTimeout> | undefined
  const __deadline = new Promise<never>((_, reject) => { __timer = setTimeout(() => reject(new Error('Release request timeout')), 10000) })
  try {
    for (;;) {
      const __chunk = await Promise.race([__reader.read(), __deadline])
      if (__chunk.done) break
      __size += __chunk.value.byteLength
      if (__size > 16384) throw new Error('Release request is too large')
      __chunks.push(__chunk.value)
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(Buffer.concat(__chunks)))
  } finally {
    clearTimeout(__timer)
    await __reader.cancel().catch(() => {})
    __reader.releaseLock()
  }

}

function principal(value: a7mc_update_principal): a7mc_update_principal {

  return { repository_id:value.repository_id, owner_id:value.owner_id, source_sha:value.source_sha,
    workflow_sha:value.workflow_sha, run_id:value.run_id, run_attempt:value.run_attempt }

}

function bytea(value: string): Buffer {

  if (!/^\\x[0-9a-f]{64}$/.test(value) || value.length !== 66) throw new Error('Invalid stored digest')
  return Buffer.from(value.slice(2), 'hex')

}

/**
 * @description Build the three private release handlers with one verified server policy.
 * @param services Trusted server configuration and optional transaction adapter for isolated tests.
 * @returns A request handler that never registers or activates a runtime core.
 */
export function a7mc_create_update_broker(services: dependencies) {

  const __db = services.database ?? database
  return async (req: NextRequest, op: operation): Promise<NextResponse> => {
    let __value: unknown
    try { __value = await body(req, op) } catch { return denied(400) }
    const __key = req.headers.get('idempotency-key') ?? ''
    const __token = req.headers.get('authorization')!.slice(7)
    let __request: contract.a7mc_reserve_request | contract.a7mc_upload_request | contract.a7mc_finalize_request
    try {
      __request = op === 'reserve' ? contract.a7mc_parse_release_reserve(__value, __key)
        : op === 'upload' ? contract.a7mc_parse_release_upload(__value, __key) : contract.a7mc_parse_release_finalize(__value)
    } catch { return denied(400) }
    try {
      const __reservation = op === 'reserve' ? null : await __db.a7mc_update_reservation((__request as contract.a7mc_upload_request).release_id)
      if (op !== 'reserve' && !__reservation) return denied(403)
      const __purpose = op === 'reserve' ? (__request as contract.a7mc_reserve_request).purpose : __reservation!.purpose
      const __script = op === 'reserve' ? (__request as contract.a7mc_reserve_request).script_id : __reservation!.script_id
      if (!services.scripts.has(__script)) return denied(403)
      let __identity: a7mc_update_principal
      try {
        const __run = contract.a7mc_release_idempotency(__key, op === 'upload' ? 'grant' : op,
          op === 'upload' ? (__request as contract.a7mc_upload_request).kind : __purpose)
        const __source = op === 'reserve' ? (__request as contract.a7mc_reserve_request).source_sha : __reservation!.source_sha
        __identity = principal(await services.verify(__token, { ...__run, source_sha:__source }))
      } catch { return denied(403) }
      const __base = { principal:__identity, idempotency_key:__key, request_hash:contract.a7mc_release_request_hash(__request) }
      if (op === 'reserve') return result(await __db.a7mc_update_reserve({ ...__base, request:__request as contract.a7mc_reserve_request }))
      if (op === 'upload') {
        const __upload = __request as contract.a7mc_upload_request
        const __grant_id = randomUUID()
        const __grant = await services.storage.grant({ release_id:__upload.release_id, grant_id:__grant_id, artifact: {
          artifact_id:__upload.artifact_id, kind:__upload.kind, size:BigInt(__upload.size_dec), sha256:Buffer.from(__upload.sha256_b64url,'base64url'),
        } })
        const __receipt = { schema:'a7mc-update-upload/1', status:'granted', grant_id:__grant_id, method:'PUT',
          upload_url:__grant.upload_url, required_headers:__grant.required_headers, expires_at_dec:String(__grant.expires_at_s) }
        return result(await __db.a7mc_update_grant({ ...__base, release_id:__upload.release_id, grant_id:__grant_id,
          artifact_id:__upload.artifact_id, kind:__upload.kind, size:__upload.size_dec, sha256:Buffer.from(__upload.sha256_b64url,'base64url'),
          expires_at:new Date(__grant.expires_at_s * 1000).toISOString(), receipt:__receipt }))
      }
      const __finalize = __request as contract.a7mc_finalize_request
      const __input = { ...__base, release_id:__finalize.release_id, deployment_reservation_id:__finalize.deployment_reservation_id,
        artifact_grant_ids:__finalize.artifact_grant_ids }
      const __prepared = await __db.a7mc_update_finalize_prepare(__input)
      if (__prepared.decision !== 'allow') return result(__prepared)
      const __row = __prepared.reservation!, __deployment = __prepared.deployment!, __grants = __prepared.grants!
      if (!__row || !__deployment || !__grants || __row.release_id !== __finalize.release_id
          || __deployment.id !== __finalize.deployment_reservation_id || __row.purpose !== __purpose) throw new Error('Invalid release preparation')
      const __certificate = services.signing.certificates.get(__purpose)
      if (!__certificate) throw new Error('Missing release delegation')
      const __artifacts: manifest.a7mc_update_artifact[] = __grants.map(grant => ({ artifact_id:grant.artifact_id, kind:grant.kind, size:BigInt(grant.size), sha256:bytea(grant.sha256) }))
        .sort((left,right) => (left.kind === 'app_exe' ? 0 : 1) - (right.kind === 'app_exe' ? 0 : 1))
      const __signed = manifest.a7mc_sign_update_manifest({ purpose:__purpose, release_id:__row.release_id, semver:__row.semver,
        source_sha:__row.source_sha, run_id:__row.principal.run_id, min_bootstrap_semver:__row.min_bootstrap_semver,
        created_at_s:BigInt(__deployment.created_at_s), artifacts:__artifacts,
        ...(__purpose === 'app' ? { core_build_id:__row.auth_build_id, runtime_auth_release_id:__row.auth_release_id, runtime_auth_build_id:__row.auth_build_id } : {}),
      }, { ...services.signing, certificate:__certificate, sequence:BigInt(__deployment.sequence), now_s:BigInt(Math.floor(Date.now()/1000)) })
      const __verified = []
      for (const __grant of __grants) {
        const __artifact = __artifacts.find(value => value.artifact_id === __grant.artifact_id)!
        const __object = await services.storage.finalize({ release_id:__row.release_id, grant_id:__grant.id, artifact:__artifact })
        __verified.push({ grant_id:__grant.id, size:__object.size.toString(), sha256:__object.sha256, final_key:__object.object_key })
      }
      const __receipt = { schema:'a7mc-update-finalize/1', status:'owner', purpose:__purpose, release_id:__row.release_id,
        auth_release_id_or_empty:__row.auth_release_id, deployment_id:__deployment.id, deployment_seq_dec:String(__deployment.sequence),
        manifest_raw_b64:__signed.raw.toString('base64url'), manifest_sha256_b64:__signed.sha256.toString('base64url'), manifest_kid:__signed.kid,
        manifest_sig_b64:__signed.signature.toString('base64url'), delegation_raw_b64:__certificate.raw.toString('base64url'),
        delegation_root_kid:__certificate.root_kid, delegation_root_sig_b64:__certificate.signature.toString('base64url') }
      return result(await __db.a7mc_update_finalize_commit({ ...__input, artifacts:__verified, manifest_raw:__signed.raw,
        manifest_hash:__signed.sha256, manifest_kid:__signed.kid, manifest_sig:__signed.signature, delegation_raw:__certificate.raw,
        delegation_root_kid:__certificate.root_kid, delegation_root_sig:__certificate.signature, receipt:__receipt }))
    } catch { return denied(503) }
  }

}

let __handler: ReturnType<typeof a7mc_create_update_broker> | undefined

/**
 * @description Dispatch a private release request only after all signing and storage configuration is present.
 * @param req Incoming broker request.
 * @param op Exact route operation.
 * @returns Private broker receipt or sanitized failure.
 */
export async function a7mc_update_broker(req: NextRequest, op: operation): Promise<NextResponse> {

  try {
    if (process.env.A7MC_RELEASE_BROKER_ENABLED !== '1') return denied(503)
    __handler ??= a7mc_create_update_broker(config.a7mc_get_update_config())
    return await __handler(req, op)
  } catch { return denied(503) }

}
