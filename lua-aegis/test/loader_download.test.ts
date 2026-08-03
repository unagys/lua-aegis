import assert                              from 'node:assert/strict'
import { readFileSync }                    from 'node:fs'
import { resolve }                         from 'node:path'
import test                                from 'node:test'
import { NextRequest }                     from 'next/server'
import { build_loader_download_source }   from '@core/loader/loader_download'
import { GET as download_loader_get,
         POST as download_loader_post }    from '@/app/api/v3/projects/[project_uuid]/scripts/[script_uuid]/loader/route'

const __params = {
  params: Promise.resolve({
    project_uuid: '11111111-1111-4111-8111-111111111111',
    script_uuid : '22222222-2222-4222-8222-222222222222',
  }),
}

test('downloaded loader targets the canonical loader origin without a redirect', () => {

  const __source = build_loader_download_source(
    'https://loader.luaegis.net',
    'f3c422c0-a7da-4a8b-9b03-f560cbc4ca98',
  )

  assert.equal(
    __source,
    'loadstring(game:HttpGet("https://loader.luaegis.net/scripts/v4/loaders/f3c422c0-a7da-4a8b-9b03-f560cbc4ca98.lua"))()\n',
  )
  assert.equal(__source.includes('https://luaegis.net/'), false)

})

test('embedded keys stay out of request URLs and enter through the loader argument', () => {

  const __key    = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345'
  const __source = build_loader_download_source(
    'https://loader.luaegis.net',
    'f3c422c0-a7da-4a8b-9b03-f560cbc4ca98',
    __key,
  )

  assert.equal(__source.includes('?key='), false)
  assert.equal(__source.includes(`)(${JSON.stringify(__key)})`), true)

})

test('embedded keys reject malformed and injectable values', () => {

  for (const __key of [
    'short',
    'key"));error("injected',
    'AbCdEfGhIjKlMnOpQrStUvWxYz01234-',
  ]) {
    assert.throws(() => build_loader_download_source(
      'https://loader.luaegis.net',
      'f3c422c0-a7da-4a8b-9b03-f560cbc4ca98',
      __key,
    ))
  }

})

test('personalized downloads accept keys only through an authenticated POST body', () => {

  const __controller = readFileSync(resolve(
    process.cwd(),
    'controller/v3/projects/v3.script_loader.controller.ts',
  ), 'utf8')
  const __route = readFileSync(resolve(
    process.cwd(),
    'app/api/v3/projects/[project_uuid]/scripts/[script_uuid]/loader/route.ts',
  ), 'utf8')

  assert.match(__controller, /searchParams\.has\('key'\)/)
  assert.match(__controller, /'KEY_IN_URL'/)
  assert.doesNotMatch(__controller, /searchParams\.get\('key'\)/)
  assert.match(__controller, /const __body_text = await req\.text\(\)/)
  assert.match(__controller, /body = JSON\.parse\(__body_text\)/)
  assert.match(__route, /export async function POST/)

})

test('loader route rejects URL credentials and malformed POST bodies before authorization', async () => {

  const __query_response = await download_loader_get(new NextRequest(
    'http://localhost/api/v3/projects/11111111-1111-4111-8111-111111111111/scripts/22222222-2222-4222-8222-222222222222/loader?key=AbCdEfGhIjKlMnOpQrStUvWxYz012345',
  ), __params)
  const __query_body = await __query_response.json()

  assert.equal(__query_response.status, 400)
  assert.equal(__query_body.success, false)
  assert.equal(__query_body.code, 'KEY_IN_URL')

  const __body_response = await download_loader_post(new NextRequest(
    'http://localhost/api/v3/projects/11111111-1111-4111-8111-111111111111/scripts/22222222-2222-4222-8222-222222222222/loader',
    { method: 'POST', body: JSON.stringify({ key: 'short' }) },
  ), __params)
  const __body = await __body_response.json()

  assert.equal(__body_response.status, 400)
  assert.equal(__body.success, false)
  assert.equal(__body.code, 'INVALID_KEY')

})

test('dashboard loader downloads keep the object URL alive through the click lifecycle', () => {

  for (const __path of [
    'app/(dashboard)/scripts/page.tsx',
    'app/(dashboard)/scripts/elements/script_detail_modal.tsx',
  ]) {
    const __source = readFileSync(resolve(process.cwd(), __path), 'utf8')
    assert.match(__source, /document\.body\.appendChild\(a\)[\s\S]*a\.click\(\)[\s\S]*a\.remove\(\)/)
    assert.match(__source, /window\.setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 1_000\)/)
  }

})
