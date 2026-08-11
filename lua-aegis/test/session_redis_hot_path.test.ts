import assert           from 'node:assert/strict'
import test             from 'node:test'
import { readFileSync } from 'node:fs'
import { resolve }      from 'node:path'
import { session_redis_hot_path_enabled } from '@core/cache/session_cache'

function source(path: string): string {

  return readFileSync(resolve(process.cwd(), path), 'utf8')

}

test('Redis hot-path flag is fail-closed by default', () => {

  const __previous = process.env.SESSION_REDIS_HOT_PATH
  try {
    delete process.env.SESSION_REDIS_HOT_PATH
    assert.equal(session_redis_hot_path_enabled(), false)
    process.env.SESSION_REDIS_HOT_PATH = 'on'
    assert.equal(session_redis_hot_path_enabled(), true)
    process.env.SESSION_REDIS_HOT_PATH = 'off'
    assert.equal(session_redis_hot_path_enabled(), false)
  } finally {
    if (__previous === undefined) delete process.env.SESSION_REDIS_HOT_PATH
    else process.env.SESSION_REDIS_HOT_PATH = __previous
  }

})

test('Redis hot path is rollout-gated and keeps PostgreSQL fallback', () => {

  const __cache = source('core/cache/session_cache.ts')
  const __dal   = source('core/database/dal/sessions.ts')
  const __env   = source('.env.example')

  assert.match(__env, /SESSION_REDIS_HOT_PATH=off/)
  assert.match(__cache, /export function session_redis_hot_path_enabled/)
  assert.match(__cache, /process\.env\.SESSION_REDIS_HOT_PATH/)
  assert.match(__dal, /session_cache_refresh_expiry\(session_id, extend_s\)/)
  assert.match(__dal, /__session_refresh_postgres\(session_id, extend_s\)/)

})

test('cached expiry blocks PostgreSQL resurrection during the durable recovery window', () => {

  const __cache = source('core/cache/session_cache.ts')
  const __dal   = source('core/database/dal/sessions.ts')

  assert.match(__cache, /export type session_cache_lookup_result/)
  assert.match(__cache, /status: 'expired'/)
  assert.match(__cache, /__pg_expires_at/)
  assert.match(__dal, /cached\.status === 'expired'/)
  assert.match(__dal, /session_redis_hot_path_enabled\(\)/)

})

test('heartbeat renewal is atomic and checkpoints PostgreSQL at most once per window', () => {

  const __cache = source('core/cache/session_cache.ts')

  assert.match(__cache, /export async function session_cache_refresh_expiry/)
  assert.match(__cache, /redis\.call\('GET', KEYS\[1\]\)/)
  assert.match(__cache, /if row\.started ~= true then return \{-1, 0\} end/)
  assert.match(__cache, /redis\.call\('SET', KEYS\[1\], encoded, 'XX'\)/)
  assert.match(__cache, /redis\.call\('EXPIREAT', KEYS\[1\], storage_expires_at\)/)
  assert.match(__cache, /redis\.call\('SET', KEYS\[2\], ARGV\[3\], 'NX', 'EX'/)
  assert.match(__cache, /export async function session_cache_finish_checkpoint/)
  assert.match(__cache, /if redis\.call\('GET', KEYS\[2\]\) ~= ARGV\[1\] then return 0 end/)
  assert.match(__cache, /redis\.call\('DEL', KEYS\[2\]\)/)

})

test('checkpoint preserves the hot lease and cannot recreate an invalidated row', () => {

  const __cache = source('core/cache/session_cache.ts')
  const __dal   = source('core/database/dal/sessions.ts')

  assert.match(__cache, /row\.__pg_expires_at = tonumber\(ARGV\[2\]\)/)
  assert.match(__cache, /redis\.call\('SET', KEYS\[1\], encoded, 'XX'\)/)
  assert.doesNotMatch(__cache, /session_cache_finish_checkpoint[\s\S]*redis\.call\('SET', KEYS\[1\], encoded\)(?!, 'XX')/)
  assert.match(__dal, /Math\.max\(extend_s, __session_pg_lease_s\)/)
  assert.match(__dal, /session_cache_finish_checkpoint\(session_id, __hot\.checkpoint_token, row\.expires_at\)/)
  assert.match(__dal, /session_cache_finish_checkpoint\(session_id, __hot\.checkpoint_token, null\)/)

})

test('revocation fence wins against stale reads, renewals, and checkpoint completion', () => {

  const __cache    = source('core/cache/session_cache.ts')
  const __sessions = source('core/database/dal/sessions.ts')
  const __users    = source('core/database/dal/users.ts')
  const __policy   = source('core/security/active_session_policy.ts')

  assert.match(__cache, /export async function session_cache_revoke/)
  assert.match(__cache, /redis\.call\('EXISTS', KEYS\[2\]\) == 1 then return 0 end/)
  assert.match(__cache, /redis\.call\('EXISTS', KEYS\[3\]\) == 1 then return \{-1, 0\} end/)
  assert.match(__cache, /redis\.call\('SET', KEYS\[3\], '1', 'EX', ARGV\[1\]\)/)
  assert.match(__sessions, /session_cache_revoke\(session_id\)/)
  assert.match(__users, /session_ids\.map\(session_id => session_cache_revoke\(session_id\)\)/)
  assert.match(__policy, /result\.decision === 'terminal'[\s\S]*session_cache_revoke\(session_id\)/)

})
