import assert                     from 'node:assert/strict'
import { createHmac }             from 'node:crypto'
import { readFile }               from 'node:fs/promises'
import test                       from 'node:test'
import { NextRequest }            from 'next/server'
import { GET }                    from '@/app/scripts/v4/req/luaegisinit.luau/route'
import { close_redis, get_redis } from '@core/cache/redis'

test('shared loader query versions always resolve to the same latest body', async () => {
  try {
    const stale_request = new NextRequest('http://localhost/scripts/v4/req/luaegisinit.luau?v=retired-build')
    const fresh_request = new NextRequest('http://localhost/scripts/v4/req/luaegisinit.luau?v=current-build')

    const stale_response = await GET(stale_request)
    const fresh_response = await GET(fresh_request)
    const stale_body     = await stale_response.text()
    const fresh_body     = await fresh_response.text()

    assert.equal(stale_response.status, 200)
    assert.equal(fresh_response.status, 200)
    assert.equal(stale_body, fresh_body)
    assert.equal(stale_response.headers.get('etag'), fresh_response.headers.get('etag'))
    assert.match(stale_response.headers.get('cache-control') ?? '', /max-age=0/)
    assert.match(stale_response.headers.get('cache-control') ?? '', /must-revalidate/)

    const retired_etag = await GET(new NextRequest(
      'http://localhost/scripts/v4/req/luaegisinit.luau?v=retired-build',
      { headers: { 'if-none-match': '"retired-artifact"' } },
    ))
    assert.equal(retired_etag.status, 200)
    assert.equal(await retired_etag.text(), fresh_body)

    const current_etag = await GET(new NextRequest(
      'http://localhost/scripts/v4/req/luaegisinit.luau?v=retired-build',
      { headers: { 'if-none-match': fresh_response.headers.get('etag') ?? '' } },
    ))
    assert.equal(current_etag.status, 304)
  } finally {
    await close_redis()
  }
})

test('shared loader cache and ETag are bound to the render contract', async () => {

  const __source = await readFile('app/scripts/v4/req/luaegisinit.luau/route.ts', 'utf8')

  assert.match(__source, /variant\s*:\s*__contract_id/)
  assert.match(__source, /const __etag = `"\$\{__identity\}"`/)
  assert.match(__source, /__rendered_fallback\?\.contract_id === __contract_id/)

})

test('shared loader rotates rendered bytes and cache identity with the runtime contract', async () => {

  const __previous_secret = process.env.BOOTSTRAP_SECRET
  const __secret_a        = 'loader-route-contract-a-00000000000000000000000000000000'
  const __secret_b        = 'loader-route-contract-b-00000000000000000000000000000000'

  try {
    process.env.BOOTSTRAP_SECRET = __secret_a
    const __response_a = await GET(new NextRequest('http://localhost/scripts/v4/req/luaegisinit.luau?contract=a'))
    const __body_a     = await __response_a.text()
    const __etag_a     = __response_a.headers.get('etag')
    const __master_a   = createHmac('sha256', __secret_a).update('bsdata-master-v1').digest('hex')

    process.env.BOOTSTRAP_SECRET = __secret_b
    const __response_b = await GET(new NextRequest('http://localhost/scripts/v4/req/luaegisinit.luau?contract=b'))
    const __body_b     = await __response_b.text()
    const __etag_b     = __response_b.headers.get('etag')
    const __master_b   = createHmac('sha256', __secret_b).update('bsdata-master-v1').digest('hex')

    assert.equal(__response_a.status, 200)
    assert.equal(__response_b.status, 200)
    assert.ok(__body_a.includes(__master_a))
    assert.ok(__body_b.includes(__master_b))
    assert.equal(__body_b.includes(__master_a), false)
    assert.notEqual(__body_a, __body_b)
    assert.notEqual(__etag_a, __etag_b)

    const __redis = get_redis()
    if (__redis && __etag_b) {
      const __identity_b = __etag_b.replaceAll('"', '')
      const __cache_key  = `loader:src:luaegisinit_dev:${__identity_b}`
      let __cached_b: string | null = null
      for (let __attempt = 0; __attempt < 20 && __cached_b === null; __attempt += 1) {
        __cached_b = await __redis.get(__cache_key)
        if (__cached_b === null) await new Promise((resolve) => setTimeout(resolve, 10))
      }
      assert.ok(__cached_b?.includes(__master_b))
      assert.equal(__cached_b?.includes(__master_a), false)
    }
  } finally {
    if (__previous_secret === undefined) delete process.env.BOOTSTRAP_SECRET
    else process.env.BOOTSTRAP_SECRET = __previous_secret
    await close_redis()
  }

})
