import assert          from 'node:assert/strict'
import test            from 'node:test'
import { NextRequest } from 'next/server'
import { GET }         from '@/app/scripts/v4/req/luaegisinit.luau/route'
import { close_redis } from '@core/cache/redis'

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
