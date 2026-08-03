import assert            from 'node:assert/strict'
import { createHash }    from 'node:crypto'
import test              from 'node:test'
import {
  verify_public_staged_sdk,
  type staged_sdk_fetch,
} from '@/scripts/staged_sdk_cache_gate'

const __public_url    = 'https://sdk.luaegis.net/sdk/library.lua'
const __source_sha    = '1'.repeat(64)
const __canary_marker = `123-${'2'.repeat(40)}`
const __body          = 'return true\n'.repeat(100)
const __body_sha      = createHash('sha256').update(__body).digest('hex')

type __fetch_item = Response | Error

function __candidate_response(
  cache_status: string,
  identity    = __canary_marker,
  etag        : string | null = `"${__body_sha}"`,
): Response {

  const __headers = new Headers({
    'cf-cache-status'                : cache_status,
    'x-lua-aegis-sdk-body-sha256'    : __body_sha,
    'x-lua-aegis-sdk-source-sha256'  : __source_sha,
    'x-lua-aegis-build-identity'     : identity,
  })
  if (etag !== null) __headers.set('etag', etag)
  return new Response(__body, {
    status : 200,
    headers: __headers,
  })

}

function __base_response(cache_status: string, identity?: string): Response {

  const __headers = new Headers({ 'cf-cache-status': cache_status })
  if (identity) __headers.set('x-lua-aegis-build-identity', identity)
  return new Response(__body, { status: 200, headers: __headers })

}

function __purge_response(success: boolean, status = 200): Response {

  return new Response(JSON.stringify({ success }), {
    status,
    headers: { 'content-type': 'application/json' },
  })

}

function __fetch_queue(items: __fetch_item[]): {
  calls: Array<{ url: string; init?: RequestInit }>
  fetch_impl: staged_sdk_fetch
} {

  const __calls: Array<{ url: string; init?: RequestInit }> = []
  const __fetch_impl: staged_sdk_fetch = async (input, init) => {
    __calls.push({ url: input.toString(), init })
    const __item = items.shift()
    if (!__item) throw new Error('Unexpected fetch')
    if (__item instanceof Error) throw __item
    return __item
  }
  return { calls: __calls, fetch_impl: __fetch_impl }

}

test('successful purge verifies the exact customer URL twice with immutable identities', async () => {

  const { calls, fetch_impl } = __fetch_queue([
    __purge_response(true),
    __candidate_response('HIT'),
    __candidate_response('HIT'),
  ])
  const __result = await verify_public_staged_sdk({
    mode                : 'candidate',
    public_url          : __public_url,
    cloudflare_token    : 'test-token',
    cloudflare_zone     : 'test-zone',
    expected_identity   : __canary_marker,
    expected_source_sha : __source_sha,
    attempts            : 1,
    retry_delay_ms      : 0,
    fetch_impl,
  })

  assert.equal(__result.purge_succeeded, true)
  assert.equal(calls.length, 3)
  assert.equal(calls[0].url, 'https://api.cloudflare.com/client/v4/zones/test-zone/purge_cache')
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { files: [__public_url] })
  assert.equal(String(calls[0].init?.body).includes('purge_everything'), false)
  assert.deepEqual(calls.slice(1).map(call => call.url), [__public_url, __public_url])

})

test('purge failures accept only two uncached exact customer responses', async () => {

  const __purge_failures: __fetch_item[] = [
    __purge_response(false, 401),
    new Error('network failure'),
    new Response('not-json', { status: 200 }),
  ]
  for (const __purge_failure of __purge_failures) {
    const { fetch_impl } = __fetch_queue([
      __purge_failure,
      __candidate_response('DYNAMIC'),
      __candidate_response('BYPASS'),
    ])
    const __result = await verify_public_staged_sdk({
      mode                : 'candidate',
      public_url          : __public_url,
      cloudflare_token    : 'test-token',
      cloudflare_zone     : 'test-zone',
      expected_identity   : __canary_marker,
      expected_source_sha : __source_sha,
      attempts            : 1,
      retry_delay_ms      : 0,
      fetch_impl,
    })
    assert.equal(__result.purge_succeeded, false)
  }

})

test('Cloudflare ETag transformations preserve the immutable public identity gate', async () => {

  for (const __etag of [`W/"${__body_sha}"`, null]) {
    const { fetch_impl } = __fetch_queue([
      __purge_response(false, 401),
      __candidate_response('DYNAMIC', __canary_marker, __etag),
      __candidate_response('DYNAMIC', __canary_marker, __etag),
    ])
    const __result = await verify_public_staged_sdk({
      mode                : 'candidate',
      public_url          : __public_url,
      cloudflare_token    : 'test-token',
      cloudflare_zone     : 'test-zone',
      expected_identity   : __canary_marker,
      expected_source_sha : __source_sha,
      attempts            : 1,
      retry_delay_ms      : 0,
      fetch_impl,
    })
    assert.equal(__result.purge_succeeded, false)
  }

})

test('Cloudflare cannot substitute an unrelated ETag for the attested SDK body', async () => {

  const { fetch_impl } = __fetch_queue([
    __purge_response(false, 401),
    __candidate_response('DYNAMIC', __canary_marker, `"${'f'.repeat(64)}"`),
  ])
  await assert.rejects(
    verify_public_staged_sdk({
      mode                : 'candidate',
      public_url          : __public_url,
      cloudflare_token    : 'test-token',
      cloudflare_zone     : 'test-zone',
      expected_identity   : __canary_marker,
      expected_source_sha : __source_sha,
      attempts            : 1,
      retry_delay_ms      : 0,
      fetch_impl,
    }),
    /Public SDK cache and identity gate failed/,
  )

})

test('an uncached response still fails when any immutable SDK attestation is missing', async () => {

  for (const __header of [
    'x-lua-aegis-sdk-body-sha256',
    'x-lua-aegis-sdk-source-sha256',
    'x-lua-aegis-build-identity',
  ]) {
    const __response = __candidate_response('DYNAMIC', __canary_marker, null)
    __response.headers.delete(__header)
    const { fetch_impl } = __fetch_queue([
      __purge_response(false, 401),
      __response,
    ])
    await assert.rejects(
      verify_public_staged_sdk({
        mode                : 'candidate',
        public_url          : __public_url,
        cloudflare_token    : 'test-token',
        cloudflare_zone     : 'test-zone',
        expected_identity   : __canary_marker,
        expected_source_sha : __source_sha,
        attempts            : 1,
        retry_delay_ms      : 0,
        fetch_impl,
      }),
      /Public SDK cache and identity gate failed/,
    )
  }

})

test('failed purge rejects every cacheable or ambiguous Cloudflare status', async () => {

  for (const __status of ['HIT', 'MISS', 'EXPIRED', 'STALE', 'UPDATING', 'REVALIDATED', '']) {
    const { fetch_impl } = __fetch_queue([
      __purge_response(false, 401),
      __candidate_response(__status),
    ])
    await assert.rejects(
      verify_public_staged_sdk({
        mode                : 'candidate',
        public_url          : __public_url,
        cloudflare_token    : 'test-token',
        cloudflare_zone     : 'test-zone',
        expected_identity   : __canary_marker,
        expected_source_sha : __source_sha,
        attempts            : 1,
        retry_delay_ms      : 0,
        fetch_impl,
      }),
      /Public SDK cache and identity gate failed/,
    )
  }

})

test('either candidate response drifting from the immutable identity fails the gate', async () => {

  const { fetch_impl } = __fetch_queue([
    __purge_response(false, 401),
    __candidate_response('DYNAMIC'),
    __candidate_response('DYNAMIC', `124-${'3'.repeat(40)}`),
  ])
  await assert.rejects(
    verify_public_staged_sdk({
      mode                : 'candidate',
      public_url          : __public_url,
      cloudflare_token    : 'test-token',
      cloudflare_zone     : 'test-zone',
      expected_identity   : __canary_marker,
      expected_source_sha : __source_sha,
      attempts            : 1,
      retry_delay_ms      : 0,
      fetch_impl,
    }),
    /Public SDK cache and identity gate failed/,
  )

})

test('base restoration accepts uncached base responses and rejects the prior canary identity', async () => {

  const __passing = __fetch_queue([
    __purge_response(false, 401),
    __base_response('DYNAMIC'),
    __base_response('BYPASS'),
  ])
  const __result = await verify_public_staged_sdk({
    mode              : 'base',
    public_url        : __public_url,
    cloudflare_token  : 'test-token',
    cloudflare_zone   : 'test-zone',
    expected_identity : __canary_marker,
    attempts          : 1,
    retry_delay_ms    : 0,
    fetch_impl        : __passing.fetch_impl,
  })
  assert.equal(__result.purge_succeeded, false)

  const __failing = __fetch_queue([
    __purge_response(false, 401),
    __base_response('DYNAMIC', __canary_marker),
  ])
  await assert.rejects(
    verify_public_staged_sdk({
      mode              : 'base',
      public_url        : __public_url,
      cloudflare_token  : 'test-token',
      cloudflare_zone   : 'test-zone',
      expected_identity : __canary_marker,
      attempts          : 1,
      retry_delay_ms    : 0,
      fetch_impl        : __failing.fetch_impl,
    }),
    /Public SDK cache and identity gate failed/,
  )

})
