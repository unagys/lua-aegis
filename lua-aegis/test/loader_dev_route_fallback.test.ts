import assert           from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve }      from 'node:path'
import test             from 'node:test'

test('development loader route serves only exact verified pending bytes', () => {

  const route = readFileSync(resolve('app/scripts/v4/req/luaegisdev.luau/route.ts'), 'utf8')

  assert.match(route, /import \{ connection, NextRequest, NextResponse \} from 'next\/server'/)
  assert.match(route, /await connection\(\)[\s\S]*req\.nextUrl\.searchParams\.get\('t'\)/)
  assert.match(route, /read_verified_pending_build/)
  assert.match(route, /const __src = __pending\.content/)
  assert.doesNotMatch(route, /substitute_dev_loader_placeholders/)
  assert.doesNotMatch(route, /read_manifest|readFileSync/)

})
