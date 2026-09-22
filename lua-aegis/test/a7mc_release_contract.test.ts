import assert from 'node:assert/strict'
import test from 'node:test'
import * as contract from '@core/auth/a7mc_release_contract'
import * as manifest from '@core/crypto/a7mc_update_manifest'

const __source = 'a'.repeat(40)
const __release = '11111111-1111-4111-8111-111111111111'
const __deployment = '22222222-2222-4222-8222-222222222222'
const __prefix = 'bimoraa/a7omic-external:1234:1'

function reserve(purpose: 'app' | 'bootstrapper') {

  return {
    schema: 'a7mc-update-reserve/1', purpose, script_id: __release, semver: '1.2.0-rc.1+build',
    version_label: `version-${__source.slice(0, 16)}`, build_id: `a7mc-${purpose}-${__source}-1234`,
    core_build_id_or_empty: purpose === 'app' ? 'core-1' : '', source_sha: __source,
    min_bootstrap_semver: '1.0.0', publisher_policy: 'free', runtime_auth_release_id_or_empty: '',
    runtime_auth_build_id_or_empty: purpose === 'app' ? 'core-1' : '',
  }

}

test('release reserve binds exact schema, unsigned policy, source, run and purpose', () => {

  for (const __purpose of ['app', 'bootstrapper'] as const) {
    const __body = reserve(__purpose)
    assert.deepEqual(contract.a7mc_parse_release_reserve(__body, `${__prefix}:reserve:${__purpose}`), __body)
    for (const __mutation of [
      { schema: 'other' }, { publisher_policy: 'strict' }, { source_sha: 'b'.repeat(40) },
      { script_id: `${__release}\n` }, { extra: true }, { runtime_auth_release_id_or_empty: __release },
      { build_id: 'custom-build' }, { version_label: 'stable' }, { semver: '1.02.0' },
    ]) assert.throws(() => contract.a7mc_parse_release_reserve({ ...__body, ...__mutation }, `${__prefix}:reserve:${__purpose}`))
  }
  assert.throws(() => contract.a7mc_parse_release_reserve({ ...reserve('bootstrapper'), core_build_id_or_empty: 'core-1' }, `${__prefix}:reserve:bootstrapper`))
  assert.throws(() => contract.a7mc_parse_release_reserve({ ...reserve('app'), runtime_auth_build_id_or_empty: 'other-core' }, `${__prefix}:reserve:app`))

})

test('release idempotency rejects other repositories, ambiguous run identity and trailing text', () => {

  assert.deepEqual(contract.a7mc_release_idempotency(`${__prefix}:grant:app_exe`, 'grant', 'app_exe'), { run_id: '1234', run_attempt: '1' })
  for (const __value of [`${__prefix}:grant:app_exe\n`, `${__prefix}:grant:app_core`, `${__prefix}:finalize:app_exe`,
    'other/a7omic-external:1234:1:grant:app_exe', 'bimoraa/a7omic-external:01234:1:grant:app_exe',
    'bimoraa/a7omic-external:../1234:1:grant:app_exe']) {
    assert.throws(() => contract.a7mc_release_idempotency(__value, 'grant', 'app_exe'))
  }

})

test('upload requires deterministic artifact UUIDv5, bounded size and canonical digest', () => {

  for (const __kind of ['app_exe', 'app_core', 'bootstrapper_exe'] as const) {
    const __body = { schema: 'a7mc-update-upload/1', release_id: __release,
      artifact_id: manifest.a7mc_update_artifact_id(__release, __kind), kind: __kind, size_dec: __kind === 'bootstrapper_exe' ? '1048576' : '42',
      sha256_b64url: Buffer.alloc(32, 7).toString('base64url'), signer_spki_b64url_or_empty: '' }
    assert.deepEqual(contract.a7mc_parse_release_upload(__body, `${__prefix}:grant:${__kind}`), __body)
    for (const __mutation of [{ artifact_id: __release }, { size_dec: '0' }, { size_dec: '043' },
      { size_dec: '536870913' }, { size_dec: '42\n' }, { sha256_b64url: `${__body.sha256_b64url}=` },
      { signer_spki_b64url_or_empty: 'untrusted' }, { extra: true }]) {
      assert.throws(() => contract.a7mc_parse_release_upload({ ...__body, ...__mutation }, `${__prefix}:grant:${__kind}`))
    }
  }

})

test('finalize rejects duplicate grants, injected fallback and unknown fields', () => {

  const __body = { schema: 'a7mc-update-finalize/1', release_id: __release, deployment_reservation_id: __deployment,
    artifact_grant_ids: [__release], fallback_deployment_id_or_empty: '' }
  assert.deepEqual(contract.a7mc_parse_release_finalize(__body), __body)
  for (const __mutation of [{ artifact_grant_ids: [] }, { artifact_grant_ids: [__release, __release] },
    { artifact_grant_ids: ['bad'] }, { fallback_deployment_id_or_empty: __deployment }, { extra: true }]) {
    assert.throws(() => contract.a7mc_parse_release_finalize({ ...__body, ...__mutation }))
  }

})

test('release receipt hashes ignore property insertion order and retain request identity', () => {

  const __body = reserve('app')
  assert.deepEqual(contract.a7mc_release_request_hash(__body), contract.a7mc_release_request_hash(Object.fromEntries(Object.entries(__body).reverse())))
  assert.notDeepEqual(contract.a7mc_release_request_hash(__body), contract.a7mc_release_request_hash({ ...__body, semver: '1.2.1' }))

})
