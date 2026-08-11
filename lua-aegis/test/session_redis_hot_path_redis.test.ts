import assert                         from 'node:assert/strict'
import test                           from 'node:test'
import { randomUUID as random_uuid }  from 'node:crypto'
import { get_redis,
         close_redis }                from '@core/cache/redis'
import { session_cache_seed,
         session_cache_lookup,
         session_cache_refresh_expiry,
         session_cache_finish_checkpoint,
         session_cache_invalidate,
         session_cache_revoke }       from '@core/cache/session_cache'
import type { session_row }           from '@/models/db'

function row(session_id: string, expires_at: number): session_row {

  return {
    session_id,
    started   : true,
    executions: 1,
    expires_at,
    created_at: new Date().toISOString(),
    metadata  : { key: 'integration-only' },
  }

}

test('Redis hot lease checkpoints once and never resurrects an invalidated row', {
  skip: !process.env.REDIS_URL,
}, async () => {

  const redis = get_redis()
  assert.ok(redis)

  const __session_id  = random_uuid()
  const __key         = `sess:row:${__session_id}`
  const __revoked_key = `sess:revoked:${__session_id}`
  const __now         = Math.floor(Date.now() / 1000)

  try {
    await session_cache_seed(row(__session_id, __now + 60))

    const __claimed = await session_cache_refresh_expiry(__session_id, 360)
    assert.equal(__claimed.status, 'checkpoint')
    if (__claimed.status !== 'checkpoint') return

    const __parallel = await session_cache_refresh_expiry(__session_id, 360)
    assert.equal(__parallel.status, 'updated')

    const __pg_expires_at = __now + 600
    assert.equal(await session_cache_finish_checkpoint(
      __session_id,
      __claimed.checkpoint_token,
      __pg_expires_at,
    ), true)

    const __stored_raw = await redis.get(__key)
    assert.ok(__stored_raw)
    const __stored = JSON.parse(__stored_raw) as { expires_at: number; __pg_expires_at: number }
    assert.equal(__stored.expires_at, __parallel.expires_at)
    assert.equal(__stored.__pg_expires_at, __pg_expires_at)
    assert.ok(await redis.ttl(__key) > 500)

    __stored.expires_at = __now - 1
    await redis.set(__key, JSON.stringify(__stored), 'EXAT', __pg_expires_at)
    assert.deepEqual(await session_cache_lookup(__session_id), { status: 'expired' })

    __stored.expires_at = __now + 360
    __stored.__pg_expires_at = __now + 60
    await redis.set(__key, JSON.stringify(__stored), 'EXAT', __now + 360)
    const __late = await session_cache_refresh_expiry(__session_id, 360)
    assert.equal(__late.status, 'checkpoint')
    if (__late.status !== 'checkpoint') return

    await session_cache_invalidate(__session_id)
    assert.equal(await session_cache_finish_checkpoint(
      __session_id,
      __late.checkpoint_token,
      __now + 600,
    ), false)
    assert.equal(await redis.exists(__key), 0)

    await session_cache_seed({ ...row(__session_id, __now + 60), started: false })
    assert.deepEqual(await session_cache_refresh_expiry(__session_id, 360), { status: 'expired' })

    await session_cache_revoke(__session_id)
    await session_cache_seed(row(__session_id, __now + 360))
    assert.deepEqual(await session_cache_lookup(__session_id), { status: 'expired' })
    assert.equal(await redis.exists(__key), 0)
  } finally {
    await session_cache_invalidate(__session_id)
    await redis.del(__revoked_key)
    await close_redis()
  }

})
