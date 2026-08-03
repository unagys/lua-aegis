import assert                              from 'node:assert/strict'
import { readFileSync }                    from 'node:fs'
import { resolve }                         from 'node:path'
import test                                from 'node:test'
import { build_loader_download_source }   from '@core/loader/loader_download'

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

test('embedded keys are URL encoded and cannot escape the Lua string', () => {

  const __source = build_loader_download_source(
    'https://loader.luaegis.net',
    'f3c422c0-a7da-4a8b-9b03-f560cbc4ca98',
    'key"));error("injected',
  )

  assert.match(__source, /key=key%22%29%29%3Berror%28%22injected/)
  assert.equal(__source.includes('error("injected'), false)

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
