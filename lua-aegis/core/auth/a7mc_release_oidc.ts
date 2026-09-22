import * as jose from 'jose'

const __issuer        = 'https://token.actions.githubusercontent.com'
const __repository    = 'bimoraa/a7omic-external'
const __repository_id = '1338450397'
const __owner_id      = '139134194'
const __workflow      = '.github/workflows/a7mc_update_release.yml'
const __ref           = 'refs/heads/main'
const __environment   = 'a7mc-release'
const __sha           = /^[0-9a-f]{40}$/
const __decimal       = /^[1-9][0-9]{0,19}$/
const __max_api_bytes = 128 * 1024
const __max_age_s     = 300
const __max_ttl_s     = 600

export interface a7mc_release_oidc_policy {
  audience             : string
  allowed_workflow_shas: readonly string[]
  github_read_token    : string
}

export interface a7mc_release_run_identity {
  source_sha : string
  run_id     : string
  run_attempt: string
}

export interface a7mc_release_principal extends a7mc_release_run_identity {
  repository_id: string
  owner_id     : string
  workflow_sha : string
  token_id     : string
  expires_at_s : number
}

export interface a7mc_release_oidc_services {
  key_resolver?: jose.JWTVerifyGetKey
  github_fetch?: typeof fetch
  now         ?: () => Date
}

function reject(): never {

  throw new Error('A7MC release authorization rejected')

}

function record(value: unknown): Record<string, unknown> {

  if (!value || typeof value !== 'object' || Array.isArray(value)) reject()
  return value as Record<string, unknown>

}

function decimal(value: unknown): string {

  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value <= 0) reject()
    return String(value)
  }
  if (typeof value !== 'string' || !__decimal.test(value) || value.endsWith('\n')) reject()
  return value

}

function timestamp(value: unknown): number {

  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) reject()
  return value

}

function repository(value: unknown): void {

  const __value = record(value)
  const __owner = record(__value.owner)
  if (decimal(__value.id) !== __repository_id || __value.full_name !== __repository
      || __value.private !== true || decimal(__owner.id) !== __owner_id || __owner.login !== 'bimoraa') reject()

}

async function github_json(path: string, token: string, request: typeof fetch): Promise<Record<string, unknown>> {

  const __response = await request(`https://api.github.com/repos/${__repository}/${path}`, {
    method  : 'GET',
    redirect: 'error',
    cache   : 'no-store',
    signal  : AbortSignal.timeout(5000),
    headers : {
      authorization         : `Bearer ${token}`,
      accept                : 'application/vnd.github+json',
      'x-github-api-version' : '2026-03-10',
      'user-agent'          : 'lua-aegis-a7mc-release/1',
    },
  })
  if (!__response.body) reject()
  const __length = __response.headers.get('content-length')
  const __reader = __response.body.getReader()
  const __parts: Uint8Array[] = []
  let __size = 0
  try {
    if (__response.status !== 200 || (__length !== null
        && (!/^[0-9]+$/.test(__length) || Number(__length) > __max_api_bytes))) reject()
    for (;;) {
      const __chunk = await __reader.read()
      if (__chunk.done) break
      __size += __chunk.value.byteLength
      if (__size > __max_api_bytes) reject()
      __parts.push(__chunk.value)
    }
    return record(JSON.parse(Buffer.concat(__parts).toString('utf8')))
  } finally {
    await __reader.cancel().catch(() => {})
    __reader.releaseLock()
  }

}

async function provenance(identity: a7mc_release_run_identity, token: string, request: typeof fetch): Promise<void> {

  const [__run, __branch, __environment_state] = await Promise.all([
    github_json(`actions/runs/${identity.run_id}/attempts/${identity.run_attempt}`, token, request),
    github_json('branches/main', token, request),
    github_json(`environments/${__environment}`, token, request),
  ])
  repository(__run.repository)
  repository(__run.head_repository)
  if (decimal(__run.id) !== identity.run_id || decimal(__run.run_attempt) !== identity.run_attempt
      || __run.head_sha !== identity.source_sha || __run.head_branch !== 'main'
      || __run.event !== 'push' || __run.status !== 'in_progress' || __run.conclusion !== null
      || ![__workflow, `${__workflow}@${__ref}`, `${__workflow}@main`].includes(String(__run.path))) reject()
  if (__branch.name !== 'main' || __branch.protected !== true) reject()
  const __branch_policy = record(__environment_state.deployment_branch_policy)
  if (__environment_state.name !== __environment || __branch_policy.protected_branches !== true
      || __branch_policy.custom_branch_policies !== false) reject()

}

/**
 * @description Build a fail-closed verifier for the protected desktop release workflow.
 * @param policy Server-owned audience, approved workflow commits, and read-only GitHub credential.
 * @param services Trusted construction dependencies; never derive these from a request.
 * @returns A verifier that authenticates the JWT and checks current GitHub run provenance.
 */
export function a7mc_create_release_oidc_verifier(
  policy  : a7mc_release_oidc_policy,
  services: a7mc_release_oidc_services = {},
): (token: string, expected: a7mc_release_run_identity) => Promise<a7mc_release_principal> {

  if (!/^[A-Za-z0-9:/._-]{3,256}$/.test(policy.audience) || policy.audience.endsWith('\n')
      || policy.allowed_workflow_shas.length === 0
      || policy.allowed_workflow_shas.some((sha) => !__sha.test(sha) || sha.length !== 40)
      || !/^[\x21-\x7e]{20,512}$/.test(policy.github_read_token)) reject()
  const __audience = policy.audience
  const __approved = new Set(policy.allowed_workflow_shas)
  const __api_token = policy.github_read_token
  const __keys = services.key_resolver ?? jose.createRemoteJWKSet(new URL(`${__issuer}/.well-known/jwks`), {
    timeoutDuration: 5000,
    cooldownDuration: 30000,
    cacheMaxAge: 600000,
  })
  const __request = services.github_fetch ?? fetch
  const __now = services.now ?? (() => new Date())
  return async (token, input) => {

    try {
      const expected = { source_sha: input.source_sha, run_id: input.run_id, run_attempt: input.run_attempt }
      if (typeof token !== 'string' || token.length > 16384 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
          || expected.source_sha.length !== 40 || !__sha.test(expected.source_sha)
          || decimal(expected.run_id) !== expected.run_id || decimal(expected.run_attempt) !== expected.run_attempt) reject()
      const __date = __now()
      const __time = Math.floor(__date.getTime() / 1000)
      const { payload: __claims, protectedHeader: __header } = await jose.jwtVerify(token, __keys, {
        algorithms: ['RS256'], issuer: __issuer, audience: __audience, typ: 'JWT',
        currentDate: __date, clockTolerance: 0, maxTokenAge: __max_age_s,
        requiredClaims: ['iss', 'aud', 'sub', 'iat', 'nbf', 'exp', 'jti'],
      })
      const __issued = timestamp(__claims.iat)
      const __before = timestamp(__claims.nbf)
      const __expiry = timestamp(__claims.exp)
      const __subjects = [
        `repo:${__repository}:environment:${__environment}`,
        `repo:bimoraa@${__owner_id}/a7omic-external@${__repository_id}:environment:${__environment}`,
      ]
      if (typeof __header.kid !== 'string' || __header.kid.length === 0 || __header.kid.length > 256
          || __claims.aud !== __audience || !__subjects.includes(String(__claims.sub))
          || __claims.repository !== __repository || __claims.repository_id !== __repository_id
          || __claims.repository_owner !== 'bimoraa' || __claims.repository_owner_id !== __owner_id
          || __claims.repository_visibility !== 'private' || __claims.ref !== __ref || __claims.ref_type !== 'branch'
          || __claims.environment !== __environment || __claims.event_name !== 'push'
          || __claims.workflow_ref !== `${__repository}/${__workflow}@${__ref}`
          || __claims.workflow_sha !== expected.source_sha || !__approved.has(expected.source_sha)
          || __claims.sha !== expected.source_sha || __claims.run_id !== expected.run_id
          || __claims.run_attempt !== expected.run_attempt || __claims.job_workflow_ref !== undefined
          || __claims.job_workflow_sha !== undefined || __claims.runner_environment !== 'github-hosted'
          || typeof __claims.jti !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(__claims.jti) || __claims.jti.endsWith('\n')
          || __issued > __time || __before > __time || __before < __issued - 60
          || __expiry <= __time || __expiry <= __issued || __expiry - __issued > __max_ttl_s) reject()
      await provenance(expected, __api_token, __request)
      if (Math.floor(__now().getTime() / 1000) >= __expiry) reject()
      return {
        source_sha: expected.source_sha, run_id: expected.run_id, run_attempt: expected.run_attempt,
        repository_id: __repository_id, owner_id: __owner_id, workflow_sha: expected.source_sha,
        token_id: __claims.jti, expires_at_s: __expiry,
      }
    } catch {
      return reject()
    }

  }

}
