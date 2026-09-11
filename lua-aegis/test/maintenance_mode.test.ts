import assert            from 'node:assert/strict'
import { readFile }      from 'node:fs/promises'
import test, { after }   from 'node:test'
import { fileURLToPath } from 'node:url'
import { SignJWT }       from 'jose'
import { NextRequest }   from 'next/server'
import {
  __maintenance_dashboard_discord_id,
  maintenance_dashboard_allowed,
  maintenance_dashboard_host_allowed,
  maintenance_enabled,
} from '@/lib/maintenance_mode'

const __test_env = {
  NEXT_PUBLIC_SUPABASE_URL : 'https://example.supabase.co',
  NEXT_PUBLIC_APP_URL      : 'https://luaegis.net',
  NEXT_PUBLIC_API_URL      : 'https://api.luaegis.net',
  NEXT_PUBLIC_ADS_URL      : 'https://ads.luaegis.net',
  NEXT_PUBLIC_LOADER_URL   : 'https://loader.luaegis.net',
  NEXT_PUBLIC_DOCS_URL     : 'https://docs.luaegis.net',
  NEXT_PUBLIC_SDK_URL      : 'https://sdk.luaegis.net',
  NEXT_PUBLIC_REDIRECT_URL : 'https://redirect.luaegis.net',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
  SUPABASE_ANON_KEY        : 'test-anon-key',
  JWT_SECRET               : 'test-jwt-secret',
  JWT_REFRESH_SECRET       : 'test-jwt-refresh-secret',
  INTERNAL_API_KEY         : 'test-internal-api-key',
  SCRIPT_ENCRYPTION_KEY    : 'test-script-encryption-key',
  SCRIPT_HMAC_SECRET       : 'test-script-hmac-secret',
} as const

const __previous_test_env = new Map<string, string | undefined>()
for (const [key, value] of Object.entries(__test_env)) {
  __previous_test_env.set(key, process.env[key])
  process.env[key] = value
}

after(() => {
  for (const [key, value] of __previous_test_env) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

async function __with_maintenance_ui<T>(value: string | undefined, callback: () => Promise<T> | T): Promise<T> {

  const __previous = process.env.MAINTENANCE_UI
  if (value === undefined) delete process.env.MAINTENANCE_UI
  else process.env.MAINTENANCE_UI = value

  try {
    return await callback()
  } finally {
    if (__previous === undefined) delete process.env.MAINTENANCE_UI
    else process.env.MAINTENANCE_UI = __previous
  }

}

async function __session_for(discord_id: string, expires_in = '5m'): Promise<string> {

  return new SignJWT({ discord_id, cred_epoch: 0 })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('00000000-0000-4000-8000-000000000001')
    .setIssuedAt()
    .setExpirationTime(expires_in)
    .sign(new TextEncoder().encode(__test_env.JWT_SECRET))

}

async function __refresh_for(discord_id: string, expires_in = '5m'): Promise<string> {

  return new SignJWT({ discord_id, cred_epoch: 0, token_type: 'refresh' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('00000000-0000-4000-8000-000000000001')
    .setIssuedAt()
    .setExpirationTime(expires_in)
    .sign(new TextEncoder().encode(__test_env.JWT_REFRESH_SECRET))

}

function __request(
  pathname: string,
  init: NonNullable<ConstructorParameters<typeof NextRequest>[1]> = {},
): NextRequest {

  return new NextRequest(`https://luaegis.net${pathname}`, init)

}

test('maintenance UI switch and dashboard identity are explicit', async () => {

  await __with_maintenance_ui('false', () => assert.equal(maintenance_enabled(), false))
  await __with_maintenance_ui(undefined, () => assert.equal(maintenance_enabled(), false))
  await __with_maintenance_ui('true', () => assert.equal(maintenance_enabled(), true))
  assert.equal(maintenance_dashboard_allowed(__maintenance_dashboard_discord_id), true)
  assert.equal(maintenance_dashboard_allowed('1118453649727823975'), false)
  assert.equal(maintenance_dashboard_allowed(1118453649727823974n), false)

})

test('public browser UI rewrites to the status-owning maintenance route', async () => {

  await __with_maintenance_ui('true', async () => {
    const { middleware } = await import('@/middleware')
    const res = await middleware(__request('/pricing?plan=pro', {
      headers: { accept: 'text/html,application/xhtml+xml' },
    }))

    assert.equal(res.status, 200)
    assert.equal(res.headers.get('x-middleware-rewrite'), 'https://luaegis.net/maintenance')
    assert.equal(res.headers.get('cache-control'), 'no-store, max-age=0')
    assert.equal(res.headers.get('retry-after'), '300')
    assert.match(res.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/)
  })

})

test('login and backend routes stay live during UI maintenance', async () => {

  await __with_maintenance_ui('true', async () => {
    const { middleware } = await import('@/middleware')

    const login = await middleware(__request('/login', {
      headers: { accept: 'text/html' },
    }))
    assert.equal(login.status, 307)
    assert.equal(login.headers.get('location'), 'https://luaegis.net/login?maintenance=1')

    const login_ready = await middleware(__request('/login?maintenance=1', {
      headers: { accept: 'text/html' },
    }))
    assert.equal(login_ready.status, 200)
    assert.equal(login_ready.headers.get('x-middleware-next'), '1')

    const non_owner_token = await __session_for('1118453649727823975')
    const switched_login = await middleware(__request('/login', {
      headers: {
        accept: 'text/html',
        cookie: `__atmc__sess__=${non_owner_token}`,
      },
    }))
    assert.equal(switched_login.status, 307)
    assert.equal(switched_login.headers.get('location'), 'https://luaegis.net/login?maintenance=1')
    assert.match(switched_login.headers.get('set-cookie') ?? '', /__atmc__sess__=/)
    assert.match(switched_login.headers.get('set-cookie') ?? '', /Max-Age=0/i)
    assert.doesNotMatch(switched_login.headers.get('set-cookie') ?? '', /__atmc__oauth_state__/)
    assert.doesNotMatch(switched_login.headers.get('set-cookie') ?? '', /__atmc__signup_ctx__/)
    assert.doesNotMatch(switched_login.headers.get('set-cookie') ?? '', /__atmc__ref=/)

    const __fetch = globalThis.fetch
    globalThis.fetch = async () => Response.json({ banned: false, cred_epoch: 0 })
    try {
      const owner_token = await __session_for(__maintenance_dashboard_discord_id)
      const owner_login = await middleware(__request('/login', {
        headers: {
          accept: 'text/html',
          cookie: `__atmc__sess__=${owner_token}`,
        },
      }))
      assert.equal(owner_login.status, 307)
      assert.equal(owner_login.headers.get('location'), 'https://luaegis.net/dashboard')
    } finally {
      globalThis.fetch = __fetch
    }

    const oauth = await middleware(__request('/api/v3/auth/by-discord', {
      headers: { accept: 'text/html' },
    }))
    assert.equal(oauth.status, 200)
    assert.equal(oauth.headers.get('x-middleware-next'), '1')

    const loader = await middleware(__request('/scripts/v4/loaders/example.lua', {
      headers: { accept: 'text/plain' },
    }))
    assert.equal(loader.status, 200)
    assert.equal(loader.headers.get('x-middleware-next'), '1')

    const health = await middleware(__request('/system/health'))
    assert.equal(health.status, 200)
    assert.equal(health.headers.get('x-middleware-next'), '1')

    const image = await middleware(__request('/assets/logo.png', {
      headers: { accept: 'image/avif,image/webp,image/png' },
    }))
    assert.equal(image.status, 200)
    assert.equal(image.headers.get('x-middleware-next'), '1')

    const auth_me = await middleware(__request('/api/v3/auth/me', {
      headers: { accept: 'application/json' },
    }))
    assert.equal(auth_me.status, 200)
    assert.equal(auth_me.headers.get('x-middleware-next'), '1')
  })

})

test('only the signed owner Discord session can open dashboard UI', async () => {

  await __with_maintenance_ui('true', async () => {
    const { middleware } = await import('@/middleware')
    const __fetch = globalThis.fetch
    globalThis.fetch = async () => Response.json({ banned: false, cred_epoch: 0 })

    try {
      const owner_token = await __session_for(__maintenance_dashboard_discord_id)
      const headers     = {
        accept: 'text/html',
        cookie: `__atmc__sess__=${owner_token}`,
      }
      const routes = [
        '/dashboard',
        '/project',
        '/users',
        '/settings/profile',
        '/scripts/example/analytics',
        '/integrations/discord',
        '/versions/project/script',
      ]

      for (const route of routes) {
        const res = await middleware(__request(route, { headers }))
        assert.equal(res.status, 200, route)
        assert.equal(res.headers.get('x-middleware-next'), '1', route)
      }

      const non_owner_token = await __session_for('1118453649727823975')
      const non_owner = await middleware(__request('/dashboard', {
        headers: {
          cookie: `__atmc__sess__=${non_owner_token}`,
        },
      }))
      assert.equal(non_owner.status, 200)
      assert.equal(non_owner.headers.get('x-middleware-rewrite'), 'https://luaegis.net/maintenance')

      const expired_token = await __session_for(__maintenance_dashboard_discord_id, '-1s')
      const expired = await middleware(__request('/dashboard', {
        headers: {
          accept: 'text/html',
          cookie: `__atmc__sess__=${expired_token}`,
        },
      }))
      assert.equal(expired.status, 200)

      const owner_refresh = await __refresh_for(__maintenance_dashboard_discord_id)
      const refreshed = await middleware(__request('/dashboard', {
        headers: {
          accept: 'text/html',
          cookie: `__atmc__sess__=${expired_token}; __atmc__ref__=${owner_refresh}`,
        },
      }))
      assert.equal(refreshed.status, 200)
      assert.equal(refreshed.headers.get('x-middleware-next'), '1')
      assert.match(refreshed.headers.get('set-cookie') ?? '', /__atmc__sess__=/)

      const non_owner_refresh = await __refresh_for('1118453649727823975')
      const rejected_refresh = await middleware(__request('/dashboard', {
        headers: {
          accept: 'text/html',
          cookie: `__atmc__ref__=${non_owner_refresh}`,
        },
      }))
      assert.equal(rejected_refresh.status, 200)
      assert.equal(rejected_refresh.headers.has('set-cookie'), false)
    } finally {
      globalThis.fetch = __fetch
    }
  })

})

test('dashboard host gate keeps shared-host dev and requires main in production', async () => {

  assert.equal(maintenance_dashboard_host_allowed(false, 'api'), true)
  assert.equal(maintenance_dashboard_host_allowed(false, 'unknown'), true)
  assert.equal(maintenance_dashboard_host_allowed(true, 'main'), true)
  assert.equal(maintenance_dashboard_host_allowed(true, 'docs'), false)
  assert.equal(maintenance_dashboard_host_allowed(true, 'unknown'), false)

  await __with_maintenance_ui('true', async () => {
    const { middleware } = await import('@/middleware')
    const __fetch = globalThis.fetch
    globalThis.fetch = async () => Response.json({ banned: false, cred_epoch: 0 })

    try {
      const owner_token = await __session_for(__maintenance_dashboard_discord_id)
      const res = await middleware(new NextRequest('https://docs.luaegis.net/dashboard', {
        headers: {
          accept: 'text/html',
          cookie: `__atmc__sess__=${owner_token}`,
          host  : 'docs.luaegis.net',
        },
      }))
      assert.equal(res.status, 200)
      assert.equal(res.headers.get('x-middleware-next'), '1')
    } finally {
      globalThis.fetch = __fetch
    }
  })

})

test('maintenance endpoint stays renderable and rejects mutations', async () => {

  await __with_maintenance_ui('true', async () => {
    const { middleware } = await import('@/middleware')
    const page = await middleware(__request('/maintenance', {
      headers: { accept: 'text/html' },
    }))
    assert.equal(page.status, 200)
    assert.equal(page.headers.get('x-middleware-next'), '1')
    assert.equal(page.headers.get('cache-control'), 'no-store, max-age=0')
    assert.equal(page.headers.get('retry-after'), '300')

    const { GET } = await import('@/app/maintenance/route')
    const document = GET()
    assert.equal(document.status, 503)
    assert.equal(document.headers.get('cache-control'), 'no-store, max-age=0')
    assert.equal(document.headers.get('retry-after'), '300')
    assert.match(await document.text(), /Under Maintenance/)

    const post = await middleware(__request('/maintenance', {
      method : 'POST',
      headers: { accept: 'application/json' },
    }))
    const body = await post.json() as Record<string, unknown>
    assert.equal(post.status, 503)
    assert.equal(body.success, false)
    assert.equal(body.error, 'Lua Aegis is under maintenance.')
    assert.equal(body.code, '503')
    assert.equal(typeof body.requestid, 'string')
  })

})

test('catch-all matcher is inert when UI maintenance is off', async () => {

  const { middleware } = await import('@/middleware')
  const middleware_path  = fileURLToPath(new URL('../middleware.ts', import.meta.url))
  const maintenance_path = fileURLToPath(new URL('../app/maintenance/route.ts', import.meta.url))
  const login_path       = fileURLToPath(new URL('../app/(auth)/login/page.tsx', import.meta.url))
  const source           = await readFile(middleware_path, 'utf8')
  const maintenance_route = await readFile(maintenance_path, 'utf8')
  const login_page       = await readFile(login_path, 'utf8')
  assert.match(source, /\/\(\(\?!_next\/\|_s\/\|fonts\/\)\.\*\)/)
  assert.match(maintenance_route, /if \(!maintenance_enabled\(\)\)/)
  assert.match(login_page, /if \(user && !__maintenance_login\) router\.replace\('\/dashboard'\)/)

  await __with_maintenance_ui('false', async () => {
    const res = await middleware(__request('/previously-unmatched-route'))
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('x-middleware-next'), '1')
    assert.equal(res.headers.has('content-security-policy'), false)
  })

})
