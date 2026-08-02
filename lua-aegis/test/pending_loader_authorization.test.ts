import assert                         from 'node:assert/strict'
import { createHash }                 from 'node:crypto'
import test                           from 'node:test'
import { __OPERATOR_DISCORD_ID }      from '@/lib/constants'
import { mint_dev_token,
         verify_dev_token }           from '@core/auth/dev_loader_token'
import * as loader_dev                from '@core/cache/loader_dev'
import { is_verified_pending_build_identity,
         type loader_build }          from '@core/loader/loader_builds'
import { session_allows_tlog }        from '@/controller/v9/v9.tlog.controller'

const __version   = 1_785_700_001
const __script_id = '11111111-1111-4111-8111-111111111111'
const __key_id    = '22222222-2222-4222-8222-222222222222'
const __stage_id  = 'a'.repeat(32)
const __content   = 'pending-loader-fixture'
const __sha256    = createHash('sha256').update(__content).digest('hex')

const __scope = {
  loader_version: __version,
  stage_id      : __stage_id,
  sha256        : __sha256,
}

const __config: loader_dev.loader_dev_config = {
  enabled       : true,
  dev_version   : __version,
  dev_stage_id  : __stage_id,
  dev_sha256    : __sha256,
  dev_size_bytes: Buffer.byteLength(__content, 'utf8'),
  script_ids    : [__script_id],
  key_ids       : [__key_id],
  roblox_ids    : [],
  luraph_options: {},
}

test('development tokens reject every mismatched staged build scope', () => {

  const __token = mint_dev_token(__OPERATOR_DISCORD_ID, __scope)

  assert.equal(verify_dev_token(__token, __scope).ok, true)
  assert.equal(verify_dev_token(__token, { ...__scope, loader_version: __version + 1 }).ok, false)
  assert.equal(verify_dev_token(__token, { ...__scope, stage_id: 'b'.repeat(32) }).ok, false)
  assert.equal(verify_dev_token(__token, { ...__scope, sha256: 'c'.repeat(64) }).ok, false)
  assert.equal(verify_dev_token(mint_dev_token('not-the-operator', __scope), __scope).ok, false)
  assert.equal(verify_dev_token('legacy-or-invalid-token', __scope).ok, false)

})

test('development config requires a complete immutable stage identity', () => {

  assert.equal(loader_dev.is_pinned_dev_config(__config), true)
  assert.equal(loader_dev.is_pinned_dev_config({ ...__config, enabled: false }), false)
  assert.equal(loader_dev.is_pinned_dev_config({ ...__config, dev_version: null }), false)
  assert.equal(loader_dev.is_pinned_dev_config({ ...__config, dev_version: 0 }), false)
  assert.equal(loader_dev.is_pinned_dev_config({ ...__config, dev_version: 1.5 }), false)
  assert.equal(loader_dev.is_pinned_dev_config({ ...__config, dev_stage_id: null }), false)
  assert.equal(loader_dev.is_pinned_dev_config({ ...__config, dev_sha256: null }), false)
  assert.equal(loader_dev.is_pinned_dev_config({ ...__config, dev_size_bytes: 0 }), false)

})

test('v9 staged authorization enforces token, version, and every server-side allowlist', () => {

  const __token = mint_dev_token(__OPERATOR_DISCORD_ID, __scope)
  const __input = {
    loader_version: __version,
    dev_token     : __token,
    script_id     : __script_id,
    key_id        : __key_id,
    roblox_id     : '333333333',
  }

  assert.deepEqual(loader_dev.authorize_staged_loader_session(__config, __input), { kind: 'staged' })
  assert.deepEqual(
    loader_dev.authorize_staged_loader_session(__config, { ...__input, dev_token: undefined }),
    { kind: 'denied', reason: 'token_invalid' },
  )
  assert.deepEqual(
    loader_dev.authorize_staged_loader_session(__config, { ...__input, dev_token: 'invalid' }),
    { kind: 'denied', reason: 'token_invalid' },
  )
  assert.deepEqual(
    loader_dev.authorize_staged_loader_session(__config, { ...__input, loader_version: __version + 1 }),
    { kind: 'denied', reason: 'token_unexpected' },
  )
  assert.deepEqual(
    loader_dev.authorize_staged_loader_session(__config, {
      ...__input,
      loader_version: __version + 1,
      dev_token     : undefined,
    }),
    { kind: 'normal' },
  )
  assert.deepEqual(
    loader_dev.authorize_staged_loader_session(__config, { ...__input, script_id: 'wrong-script' }),
    { kind: 'denied', reason: 'allowlist_mismatch' },
  )
  assert.deepEqual(
    loader_dev.authorize_staged_loader_session(__config, { ...__input, key_id: null }),
    { kind: 'denied', reason: 'allowlist_mismatch' },
  )
  assert.deepEqual(
    loader_dev.authorize_staged_loader_session(
      { ...__config, roblox_ids: ['444444444'] },
      __input,
    ),
    { kind: 'denied', reason: 'allowlist_mismatch' },
  )

})

test('pending build identity rejects wrong status, profile, size, and digest', () => {

  const __build: loader_build = {
    version       : __version,
    size_bytes    : Buffer.byteLength(__content, 'utf8'),
    sha256        : __sha256,
    status        : 'pending',
    created_at    : Date.now(),
    safety_profile: 'balanced-v1',
  }

  assert.equal(is_verified_pending_build_identity(__build, __content), true)
  assert.equal(is_verified_pending_build_identity({ ...__build, status: 'live' }, __content), false)
  assert.equal(is_verified_pending_build_identity({ ...__build, safety_profile: undefined }, __content), false)
  assert.equal(is_verified_pending_build_identity({ ...__build, size_bytes: __build.size_bytes + 1 }, __content), false)
  assert.equal(is_verified_pending_build_identity({ ...__build, sha256: '0'.repeat(64) }, __content), false)
  assert.equal(is_verified_pending_build_identity(null, __content), false)

})

test('tlog accepts only global testing or a complete server-stamped staged session', () => {

  const __metadata = {
    verified_staged_loader: true,
    dev_loader_version    : __version,
    dev_loader_sha256     : __sha256,
  }

  assert.equal(session_allows_tlog(true, null), true)
  assert.equal(session_allows_tlog(false, __metadata), true)
  assert.equal(session_allows_tlog(false, null), false)
  assert.equal(session_allows_tlog(false, { ...__metadata, verified_staged_loader: false }), false)
  assert.equal(session_allows_tlog(false, { ...__metadata, dev_loader_version: 0 }), false)
  assert.equal(session_allows_tlog(false, { ...__metadata, dev_loader_sha256: 'invalid' }), false)

})
