import assert           from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve }      from 'node:path'
import test             from 'node:test'

function source(path: string): string {

  return readFileSync(resolve(process.cwd(), path), 'utf8')

}

test('checkout redirects to pricing and buy starts with Discord', () => {

  const checkout = source('app/(marketing)/checkout/page.tsx')
  const next_config = source('next.config.ts')
  const buy              = source('app/buy/_buy_checkout.tsx')
  const auth             = source('controller/v3/auth/v3.auth_by_discord.controller.ts')
  const complete         = source('controller/v3/auth/v3.auth_by_discord_complete.controller.ts')
  const pricing          = source('lib/pricing.ts')
  const landing_pricing  = source('components/marketing/pricing_section.tsx')
  const pricing_page     = source('components/marketing/pricing_page.tsx')
  const storefront_page  = source('components/marketing/storefront_preview_page.tsx')
  const storefront_modal = source('components/marketing/storefront_preview_modal.tsx')
  const storefront_sales = source('components/marketing/storefront_preview_sales.tsx')
  const invite_ledger    = source('components/marketing/invite_preview_ledger.tsx')

  assert.match(checkout, /redirect\('\/pricing'\)/)
  assert.match(next_config, /source\s+: '\/checkout'/)
  assert.match(next_config, /destination: '\/pricing'/)
  assert.match(buy, /Connect Discord to continue/)
  assert.match(buy, /api\/v3\/auth\/by-discord\?return=%2Fbuy/)
  assert.match(auth, /'\/buy'/)
  assert.match(complete, /claims\.return_path === '\/buy'/)
  assert.match(pricing, /pro\s+: \{ usd: 5,/)
  assert.match(pricing, /pro_plus: \{ usd: 9,/)
  assert.match(pricing, /max\s+: \{ usd: 18,/)
  assert.match(pricing, /idr: 'Rp50\.000'/)
  assert.match(pricing, /idr: 'Rp150\.000'/)
  assert.match(pricing, /idr: 'Rp300\.000'/)
  assert.match(landing_pricing, /price \? price\.idr : tier\.price_idr/)
  assert.doesNotMatch(landing_pricing, /price\.usd/)
  assert.match(pricing_page, /price \? price\.idr : tier\.price_idr/)
  assert.doesNotMatch(pricing_page, /price\.usd/)
  assert.match(buy, /Prices are listed in Indonesian rupiah \(IDR\)/)
  assert.match(buy, /PayPal currently processes this plan as US\$/)
  assert.match(buy, /\{price\.idr\}/)
  for (const public_surface of [landing_pricing, pricing_page, storefront_page, storefront_modal, storefront_sales, invite_ledger]) {
    assert.doesNotMatch(public_surface, /\bUSD\b/)
    assert.doesNotMatch(public_surface, /\$\d/)
  }
  assert.match(storefront_page, /Rp129\.000/)
  assert.match(storefront_modal, /defaultValue="IDR"/)
  assert.match(storefront_sales, /Rp20\.800\.000/)
  assert.match(invite_ledger, /Rp195\.000 cash/)

})

test('public contact exposes the registered business details', () => {

  const contact = source('app/(marketing)/contact/page.tsx')
  const layout  = source('app/(marketing)/layout.tsx')
  const body    = source('lib/marketing_resource_content.ts')
  const footer  = source('lib/marketing_content.ts')

  assert.match(contact, /canonical: 'https:\/\/luaegis\.net\/contact'/)
  for (const public_surface of [contact, layout, body, footer]) {
    assert.match(public_surface, /ATOMIC LANCAR JAYA/)
    assert.doesNotMatch(public_surface, /ATOMIK LANCAR JAYA/)
  }
  assert.match(body, /Perseroan Perorangan/)
  assert.doesNotMatch(body, /Sole Proprietorship/)
  assert.match(body, /Business location/)
  assert.match(body, /starrykitsch@gmail\.com/)
  assert.match(body, /Monitored phone/)

})

test('public marketing middleware allows checkout, buy, and contact without a session', () => {

  const layout     = source('components/layout/layout_components.tsx')
  const middleware = source('middleware.ts')
  const public_start = middleware.indexOf('const __public_paths')
  const public_end   = middleware.indexOf('// - end-user invite-rewards', public_start)
  const protected_start = middleware.indexOf('const __protected_prefixes')
  const protected_end   = middleware.indexOf('// - M-4 fix', protected_start)
  const matcher_start = middleware.indexOf('matcher: [')
  const matcher_end   = middleware.indexOf('],', matcher_start)
  const public_paths = middleware.slice(public_start, public_end)
  const middleware_paths = middleware.slice(matcher_start, matcher_end)

  assert.ok(public_start >= 0)
  assert.ok(public_end > public_start)
  assert.ok(protected_start >= 0)
  assert.ok(protected_end > protected_start)
  assert.ok(matcher_start >= 0)
  assert.ok(matcher_end > matcher_start)

  for (const route of ['/checkout', '/buy', '/contact']) {
    const escaped = route.replaceAll('/', '\\/')

    assert.match(layout, new RegExp(`'${escaped}'`))
    assert.match(public_paths, new RegExp(`'${escaped}'`))
    assert.match(middleware_paths, new RegExp(`'${escaped}'`))
  }

  assert.doesNotMatch(middleware.slice(protected_start, protected_end), /'\/buy'/)

})
