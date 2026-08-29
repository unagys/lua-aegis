import assert                     from 'node:assert/strict'
import test                       from 'node:test'
import { public_asset_url }       from '@/lib/public_asset_url'

test('the unavailable asset host falls back to the main origin', () => {

  const __previous = process.env.NEXT_PUBLIC_ASSETS_URL
  process.env.NEXT_PUBLIC_ASSETS_URL = 'https://assets.luaegis.net/'

  try {
    const __url = public_asset_url('/assets/rewards/landing/preview1.png')
    assert.match(__url, /^https:\/\/luaegis\.net\/assets\//)
  } finally {
    if (__previous === undefined) delete process.env.NEXT_PUBLIC_ASSETS_URL
    else process.env.NEXT_PUBLIC_ASSETS_URL = __previous
  }

})
