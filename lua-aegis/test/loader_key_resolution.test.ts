import assert       from 'node:assert/strict'
import test         from 'node:test'
import { readFile } from 'node:fs/promises'
import { resolve }  from 'node:path'

async function loader_key_resolver_source(): Promise<string> {

  const source = await readFile(resolve(process.cwd(), 'core/loader/loader.template.lua'), 'utf8')
  const start  = source.indexOf('__resolve_user_key = function(ctx)')
  const end    = source.indexOf('__anti_tamper_gate = function(ctx)', start)

  assert.notEqual(start, -1, 'loader key resolver was not found')
  assert.notEqual(end, -1, 'loader key resolver boundary was not found')
  return source.slice(start, end)

}

test('loader consumes a key from the executor shared environment', async () => {
  const source = await loader_key_resolver_source()

  assert.match(source, /local __genv_ok, __genv = stdlib\.pcall\(getgenv\)/)
  assert.match(source, /if __genv_ok then __consumed_script_key = __try_env\(__genv\) end/)
  assert.ok(
    source.indexOf('__try_env(__genv)') < source.indexOf("__sealed_kick_by_key('invalid_key')"),
    'getgenv must be checked before a missing-key kick',
  )
})

test('loader clears the consumed key from the executor shared environment', async () => {
  const source = await loader_key_resolver_source()

  assert.match(source, /local g = getgenv\(\); if stdlib\.type\(g\) == 'table' then rawset\(g, 'script_key', nil\) end/)
})
