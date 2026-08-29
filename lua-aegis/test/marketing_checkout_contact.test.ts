import assert           from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve }      from 'node:path'
import test             from 'node:test'

function source(path: string): string {

  return readFileSync(resolve(process.cwd(), path), 'utf8')

}

test('public checkout exposes pricing and the authenticated purchase handoff', () => {

  const checkout = source('app/(marketing)/checkout/page.tsx')
  const body     = source('components/marketing/__checkout_page.tsx')
  const pricing  = source('lib/pricing.ts')

  assert.match(checkout, /canonical: 'https:\/\/luaegis\.net\/checkout'/)
  assert.match(body, /PLAN_PRICING/)
  assert.match(body, /href="\/buy"/)
  assert.match(body, /href="\/login\?tab=signup&next=%2Fbuy"/)
  assert.match(body, /not affiliated with, sponsored by, or endorsed by Roblox Corporation/)
  assert.match(pricing, /pro\s+: \{ usd: 5,/)
  assert.match(pricing, /pro_plus: \{ usd: 9,/)
  assert.match(pricing, /max\s+: \{ usd: 18,/)

})

test('public contact exposes the registered business details', () => {

  const contact = source('app/(marketing)/contact/page.tsx')
  const body    = source('lib/marketing_resource_content.ts')

  assert.match(contact, /canonical: 'https:\/\/luaegis\.net\/contact'/)
  assert.match(body, /ATOMIK LANCAR JAYA/)
  assert.match(body, /Business location/)
  assert.match(body, /starrykitsch@gmail\.com/)
  assert.match(body, /Monitored phone/)

})

test('public marketing middleware allows checkout and contact without a session', () => {

  const layout     = source('components/layout/layout_components.tsx')
  const middleware = source('middleware.ts')
  const public_start = middleware.indexOf('const __public_paths')
  const public_end   = middleware.indexOf('// - end-user invite-rewards', public_start)
  const matcher_start = middleware.indexOf('matcher: [')
  const matcher_end   = middleware.indexOf('],', matcher_start)
  const public_paths = middleware.slice(public_start, public_end)
  const middleware_paths = middleware.slice(matcher_start, matcher_end)

  assert.ok(public_start >= 0)
  assert.ok(public_end > public_start)
  assert.ok(matcher_start >= 0)
  assert.ok(matcher_end > matcher_start)

  for (const route of ['/checkout', '/contact']) {
    const escaped = route.replaceAll('/', '\\/')

    assert.match(layout, new RegExp(`'${escaped}'`))
    assert.match(public_paths, new RegExp(`'${escaped}'`))
    assert.match(middleware_paths, new RegExp(`'${escaped}'`))
  }

})
