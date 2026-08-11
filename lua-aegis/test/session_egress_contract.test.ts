import assert           from 'node:assert/strict'
import test             from 'node:test'
import { readFileSync } from 'node:fs'
import { resolve }      from 'node:path'

function source(path: string): string {

  return readFileSync(resolve(process.cwd(), path), 'utf8')

}

test('session writes avoid full PostgREST row representations', () => {

  const __dal            = source('core/database/dal/sessions.ts')
  const __create_start   = __dal.indexOf('export async function session_create')
  const __create_end     = __dal.indexOf('export async function session_get', __create_start)
  const __refresh_start  = __dal.indexOf('export async function session_refresh')
  const __refresh_end    = __dal.indexOf('export async function session_stamp_auth_kind', __refresh_start)
  const __create         = __dal.slice(__create_start, __create_end)
  const __refresh        = __dal.slice(__refresh_start, __refresh_end)

  assert.ok(__create_start >= 0)
  assert.ok(__create_end > __create_start)
  assert.ok(__refresh_start >= 0)
  assert.ok(__refresh_end > __refresh_start)
  assert.doesNotMatch(__create, /\.select\(|\.single\(/)
  assert.match(__refresh, /\.select\('expires_at'\)/)
  assert.doesNotMatch(__refresh, /\.select\(\)/)
  assert.match(__refresh, /Promise<session_refresh_row \| null>/)

})

test('legacy refresh stays authoritative and only aligns an existing cache row', () => {

  const __cache            = source('core/cache/session_cache.ts')
  const __dal              = source('core/database/dal/sessions.ts')
  const __refresh_start    = __dal.indexOf('export async function session_refresh')
  const __refresh_end      = __dal.indexOf('export async function session_stamp_auth_kind', __refresh_start)
  const __align_start      = __cache.indexOf('export async function session_cache_align_expiry')
  const __invalidate_start = __cache.indexOf('export async function session_cache_invalidate')
  const __refresh          = __dal.slice(__refresh_start, __refresh_end)
  const __align            = __cache.slice(__align_start, __invalidate_start)

  assert.match(__refresh, /\.update\(\{ expires_at: __expires_at \}\)/)
  assert.match(__refresh, /session_cache_align_expiry\(session_id, row\.expires_at, __now\)/)
  assert.doesNotMatch(__refresh, /session_cache_refresh_ttl|session_cache_commit_refresh/)
  assert.match(__align, /redis\.call\('SET', KEYS\[1\], encoded, 'XX'\)/)
  assert.doesNotMatch(__align, /redis\.call\('SET', KEYS\[1\], encoded, 'EX'/)

})

test('heartbeat callers reuse loaded state and resume merges only the new expiry', () => {

  const __store  = source('core/security/session_store.ts')
  const __v8     = source('controller/v8/v8.heartbeat.controller.ts')
  const __v9     = source('controller/v9/v9.heartbeat.controller.ts')
  const __resume = source('controller/v9/v9.rs.controller.ts')
  const __server = source('server.ts')

  assert.match(__store, /return sessions_dal\.session_refresh\(session_id, extend_s\)/)
  assert.doesNotMatch(__store, /known_expires_at/)
  assert.match(__v8, /session_refresh\(session_id, __hb_extend_s, __raw_session\.started\)/)
  assert.match(__v9, /session_refresh\(session_id, __hb_extend_s, __raw_session\.started\)/)
  assert.match(__v9, /const __lease_until = refreshed\.expires_at/)
  assert.doesNotMatch(__v9, /__lease_until = Math\.max/)
  assert.match(__resume, /const updated = \{ \.\.\.session, expires_at: __refreshed\.expires_at \}/)
  assert.match(__server, /let __row\s+= await sessions_dal\.session_get\(__session_id\)/)
  assert.match(__server, /\{ \.\.\.__row, expires_at: __refreshed\.expires_at \}/)

})
