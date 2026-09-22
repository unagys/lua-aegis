import assert from 'node:assert/strict'
import test   from 'node:test'
import * as jose from 'jose'
import * as crypto from 'node:crypto'
import * as release_oidc from '@core/auth/a7mc_release_oidc'

const __time = 1800000000
const __sha = 'a'.repeat(40)
const __repo = { id: 1338450397, full_name: 'bimoraa/a7omic-external', private: true, owner: { id: 139134194, login: 'bimoraa' } }
const __identity = { source_sha: __sha, run_id: '35709121191', run_attempt: '1' }
const __policy = { audience: 'https://api.luaegis.net/a7mc-release', allowed_workflow_shas: [__sha], github_read_token: 'test-only-read-token-never-a-real-credential' }
const __key_pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const __public = __key_pair.publicKey.export({ format: 'jwk' })
const __resolver = jose.createLocalJWKSet({ keys: [{ ...__public, kid: 'test-only', alg: 'RS256', use: 'sig' }] })

function claims(): jose.JWTPayload {

  return {
    iss: 'https://token.actions.githubusercontent.com', aud: __policy.audience,
    sub: 'repo:bimoraa/a7omic-external:environment:a7mc-release',
    iat: __time - 30, nbf: __time - 60, exp: __time + 270, jti: 'test-only-token-identity',
    repository: 'bimoraa/a7omic-external', repository_id: '1338450397',
    repository_owner: 'bimoraa', repository_owner_id: '139134194', repository_visibility: 'private',
    ref: 'refs/heads/main', ref_type: 'branch', environment: 'a7mc-release', event_name: 'push',
    workflow_ref: 'bimoraa/a7omic-external/.github/workflows/a7mc_update_release.yml@refs/heads/main',
    workflow_sha: __sha, sha: __sha, run_id: __identity.run_id, run_attempt: '1', runner_environment: 'github-hosted',
  }

}

async function signed(values: jose.JWTPayload = claims(), key: crypto.KeyObject | CryptoKey = __key_pair.privateKey): Promise<string> {

  return new jose.SignJWT(values).setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: 'test-only' }).sign(key)

}

function github_responses(): Record<string, Record<string, unknown>> {

  return {
    [`actions/runs/${__identity.run_id}/attempts/1`]: {
      id: Number(__identity.run_id), run_attempt: 1, head_sha: __sha, head_branch: 'main',
      event: 'push', status: 'in_progress', conclusion: null,
      path: '.github/workflows/a7mc_update_release.yml', repository: structuredClone(__repo), head_repository: structuredClone(__repo),
    },
    'branches/main': { name: 'main', protected: true },
    'environments/a7mc-release': {
      name: 'a7mc-release', deployment_branch_policy: { protected_branches: true, custom_branch_policies: false },
    },
  }

}

function verifier(responses = github_responses(), policy = __policy) {

  const requests: string[] = []
  const github_fetch: typeof fetch = async (input, init) => {
    const __url = String(input)
    requests.push(__url)
    assert.equal(init?.redirect, 'error')
    assert.equal(init?.cache, 'no-store')
    assert.equal(init?.method, 'GET')
    assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${policy.github_read_token}`)
    const __prefix = 'https://api.github.com/repos/bimoraa/a7omic-external/'
    assert.ok(__url.startsWith(__prefix))
    const __value = responses[__url.slice(__prefix.length)]
    assert.ok(__value, 'only fixed provenance endpoints may be used')
    return Response.json(__value)
  }
  return {
    requests,
    verify: release_oidc.a7mc_create_release_oidc_verifier(policy, {
      key_resolver: __resolver, github_fetch, now: () => new Date(__time * 1000),
    }),
  }

}

test('release OIDC verifies signed identity and independent protected run provenance', async () => {

  const __verifier = verifier()
  assert.deepEqual(await __verifier.verify(await signed(), __identity), {
    ...__identity, repository_id: '1338450397', owner_id: '139134194', workflow_sha: __sha,
    token_id: 'test-only-token-identity', expires_at_s: __time + 270,
  })
  assert.equal(__verifier.requests.length, 3)

})

test('release OIDC supports GitHub immutable subject IDs without relaxing separate identity checks', async () => {

  const __claims = claims()
  __claims.sub = 'repo:bimoraa@139134194/a7omic-external@1338450397:environment:a7mc-release'
  assert.equal((await verifier().verify(await signed(__claims), __identity)).repository_id, '1338450397')
  __claims.repository_id = '999'
  await assert.rejects(verifier().verify(await signed(__claims), __identity), /authorization rejected/)

})

test('release OIDC rejects forged signatures before calling GitHub', async () => {

  const __attacker = await jose.generateKeyPair('RS256')
  const __verifier = verifier()
  await assert.rejects(__verifier.verify(await signed(claims(), __attacker.privateKey), __identity), /authorization rejected/)
  assert.equal(__verifier.requests.length, 0)

})

test('release OIDC rejects algorithm confusion and missing JWT header identity', async () => {

  const __hs = await new jose.SignJWT(claims()).setProtectedHeader({ alg: 'HS256', typ: 'JWT', kid: 'test-only' }).sign(new Uint8Array(32))
  await assert.rejects(verifier().verify(__hs, __identity), /authorization rejected/)
  for (const __header of [{ alg: 'RS256', kid: 'test-only' }, { alg: 'RS256', typ: 'JWT' }]) {
    const __token = await new jose.SignJWT(claims()).setProtectedHeader(__header).sign(__key_pair.privateKey)
    await assert.rejects(verifier().verify(__token, __identity), /authorization rejected/)
  }

})

test('release OIDC rejects name reuse, fork, branch, workflow, audience, and run confusion', async () => {

  const __changes: Array<[string, unknown]> = [
    ['iss', 'https://attacker.invalid'], ['aud', 'wrong-audience'], ['aud', [__policy.audience, 'extra']],
    ['sub', 'repo:bimoraa/a7omic-external:ref:refs/heads/main'], ['repository', 'attacker/a7omic-external'],
    ['repository_id', '1'], ['repository_id', 1338450397], ['repository_owner_id', '1'],
    ['repository_owner', 'attacker'], ['repository_visibility', 'public'], ['ref', 'refs/pull/1/merge'],
    ['ref_type', 'tag'], ['environment', 'preview'], ['event_name', 'pull_request_target'],
    ['workflow_ref', 'bimoraa/a7omic-external/.github/workflows/other.yml@refs/heads/main'],
    ['workflow_sha', 'b'.repeat(40)], ['sha', 'b'.repeat(40)], ['run_id', '1'], ['run_attempt', '2'],
    ['job_workflow_ref', 'attacker/repo/.github/workflows/call.yml@refs/heads/main'],
    ['job_workflow_sha', __sha], ['runner_environment', 'self-hosted'], ['jti', ''], ['jti', 'test-only-token-id\n'],
  ]
  for (const [__field, __value] of __changes) {
    const __verifier = verifier()
    await assert.rejects(__verifier.verify(await signed({ ...claims(), [__field]: __value }), __identity), /authorization rejected/, __field)
    assert.equal(__verifier.requests.length, 0, __field)
  }

})

test('release OIDC rejects expired, too-old, future, missing, and unbounded token times', async () => {

  const __changes: Array<[string, unknown]> = [
    ['iat', __time - 301], ['iat', __time + 1], ['nbf', __time + 1], ['nbf', __time - 1000],
    ['exp', __time], ['exp', __time + 601], ['exp', '1800000270'], ['iat', undefined],
    ['nbf', undefined], ['exp', undefined], ['jti', undefined],
  ]
  for (const [__field, __value] of __changes) {
    await assert.rejects(verifier().verify(await signed({ ...claims(), [__field]: __value }), __identity), /authorization rejected/, __field)
  }

})

test('release OIDC requires explicit reviewed workflow commits and complete configuration', async () => {

  for (const __change of [
    { audience: '' }, { audience: `${__policy.audience}\n` }, { allowed_workflow_shas: [] },
    { allowed_workflow_shas: ['main'] }, { allowed_workflow_shas: [`${__sha}\n`] }, { github_read_token: '' },
  ]) assert.throws(() => verifier(github_responses(), { ...__policy, ...__change }), /authorization rejected/)
  await assert.rejects(verifier(github_responses(), { ...__policy, allowed_workflow_shas: ['b'.repeat(40)] }).verify(await signed(), __identity), /authorization rejected/)

})

test('release OIDC rejects independently mismatched run metadata and missing deployment protection', async () => {

  const __run_path = `actions/runs/${__identity.run_id}/attempts/1`
  const __changes: Array<[string, string, unknown]> = [
    [__run_path, 'id', 1], [__run_path, 'run_attempt', 2], [__run_path, 'head_sha', 'b'.repeat(40)],
    [__run_path, 'head_branch', 'other'], [__run_path, 'event', 'pull_request'], [__run_path, 'status', 'completed'],
    [__run_path, 'conclusion', 'failure'], [__run_path, 'path', '.github/workflows/other.yml'],
    [__run_path, 'repository', { ...__repo, id: 1 }], [__run_path, 'head_repository', { ...__repo, id: 1 }],
    [__run_path, 'head_repository', { ...__repo, owner: { id: 1, login: 'bimoraa' } }],
    ['branches/main', 'protected', false], ['environments/a7mc-release', 'name', 'preview'],
    ['environments/a7mc-release', 'deployment_branch_policy', null],
    ['environments/a7mc-release', 'deployment_branch_policy', { protected_branches: false, custom_branch_policies: true }],
  ]
  for (const [__path, __field, __value] of __changes) {
    const __responses = github_responses()
    __responses[__path][__field] = __value
    await assert.rejects(verifier(__responses).verify(await signed(), __identity), /authorization rejected/, `${__path} ${__field}`)
  }

})

test('release OIDC fails closed on GitHub HTTP errors, malformed JSON, oversized bodies, and network errors', async () => {

  for (const __response of [
    () => new Response('no', { status: 403 }),
    () => new Response('', { status: 302, headers: { location: 'https://attacker.invalid' } }),
    () => new Response('{'),
    () => new Response('[]'),
    () => new Response('x'.repeat(128 * 1024 + 1)),
    () => new Response('{}', { headers: { 'content-length': '131073' } }),
    () => { throw new Error('private upstream detail must not leak') },
  ]) {
    const __verify = release_oidc.a7mc_create_release_oidc_verifier(__policy, {
      key_resolver: __resolver, now: () => new Date(__time * 1000), github_fetch: async () => __response(),
    })
    await assert.rejects(__verify(await signed(), __identity), { message: 'A7MC release authorization rejected' })
  }

})

test('release OIDC never uses malformed caller run IDs as GitHub paths', async () => {

  for (const __change of [{ run_id: '../secrets' }, { run_id: '01' }, { run_attempt: '0' }, { source_sha: `${__sha}\n` }]) {
    const __verifier = verifier()
    await assert.rejects(__verifier.verify(await signed(), { ...__identity, ...__change }), /authorization rejected/)
    assert.equal(__verifier.requests.length, 0)
  }

})

test('release OIDC rejects tokens that expire during provenance checks', async () => {

  let __calls = 0
  const __responses = github_responses()
  const __verify = release_oidc.a7mc_create_release_oidc_verifier(__policy, {
    key_resolver: __resolver,
    now: () => new Date((__calls === 0 ? __time : __time + 270) * 1000),
    github_fetch: async (input) => {
      __calls += 1
      const __path = String(input).replace('https://api.github.com/repos/bimoraa/a7omic-external/', '')
      return Response.json(__responses[__path])
    },
  })
  await assert.rejects(__verify(await signed(), __identity), /authorization rejected/)

})
