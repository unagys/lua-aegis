import assert                         from 'node:assert/strict'
import test                           from 'node:test'
import { NextRequest }                from 'next/server'
import * as discord_oauth             from '@core/integrations/discord_oauth'

test('Discord OAuth client IP resolution converts production proxy config errors to null', () => {
  const original_env   = process.env.NODE_ENV
  const original_proxy = process.env.TRUSTED_PROXY
  const original_error = console.error
  let logged           = ''

  Object.defineProperty(process.env, 'NODE_ENV', {
    configurable: true,
    enumerable  : true,
    value       : 'production',
    writable    : true,
  })
  Reflect.deleteProperty(process.env, 'TRUSTED_PROXY')
  console.error = (...args: unknown[]) => { logged = args.map(String).join(' ') }

  try {
    const req = new NextRequest('https://ads.luaegis.net/api/v3/r/oauth/discord/callback')
    assert.equal(discord_oauth.resolve_discord_oauth_client_ip(req, 'test callback'), null)
    assert.match(logged, /client IP resolution failed at test callback/)
  } finally {
    if (original_env === undefined) Reflect.deleteProperty(process.env, 'NODE_ENV')
    else Object.defineProperty(process.env, 'NODE_ENV', {
      configurable: true,
      enumerable  : true,
      value       : original_env,
      writable    : true,
    })
    if (original_proxy === undefined) Reflect.deleteProperty(process.env, 'TRUSTED_PROXY')
    else process.env.TRUSTED_PROXY = original_proxy
    console.error = original_error
  }
})

test('Discord OAuth fetch retries one transient network failure', async () => {
  const original_fetch = globalThis.fetch
  let attempts         = 0

  globalThis.fetch = async () => {
    attempts += 1
    if (attempts === 1) throw new TypeError('temporary network failure')
    return new Response('ok', { status: 200 })
  }

  try {
    const res = await discord_oauth.fetch_discord_oauth('https://discord.com/api/v10/users/@me')
    assert.equal(res.status, 200)
    assert.equal(attempts, 2)
  } finally {
    globalThis.fetch = original_fetch
  }
})

test('Discord OAuth fetch retries 429 and 5xx responses once', async t => {
  for (const status of [429, 502]) {
    await t.test(String(status), async () => {
      const original_fetch = globalThis.fetch
      let attempts         = 0

      globalThis.fetch = async () => {
        attempts += 1
        if (attempts === 1) {
          return new Response('retry', {
            status,
            headers: status === 429 ? { 'Retry-After': '0' } : undefined,
          })
        }
        return new Response('ok', { status: 200 })
      }

      try {
        const res = await discord_oauth.fetch_discord_oauth('https://discord.com/api/oauth2/token')
        assert.equal(res.status, 200)
        assert.equal(attempts, 2)
      } finally {
        globalThis.fetch = original_fetch
      }
    })
  }
})

test('Discord OAuth fetch never retries ordinary OAuth 4xx responses', async () => {
  const original_fetch = globalThis.fetch
  let attempts         = 0

  globalThis.fetch = async () => {
    attempts += 1
    return new Response('invalid grant', { status: 400 })
  }

  try {
    const res = await discord_oauth.fetch_discord_oauth('https://discord.com/api/oauth2/token')
    assert.equal(res.status, 400)
    assert.equal(attempts, 1)
  } finally {
    globalThis.fetch = original_fetch
  }
})

test('Discord OAuth fetch does not retry past a long Retry-After budget', async () => {
  const original_fetch = globalThis.fetch
  let attempts         = 0

  globalThis.fetch = async () => {
    attempts += 1
    return new Response('slow down', { status: 429, headers: { 'Retry-After': '30' } })
  }

  try {
    const res = await discord_oauth.fetch_discord_oauth('https://discord.com/api/oauth2/token')
    assert.equal(res.status, 429)
    assert.equal(attempts, 1)
  } finally {
    globalThis.fetch = original_fetch
  }
})
