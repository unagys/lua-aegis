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

test('loader treats the private entry key as consume-once and does not fall back when it is malformed', async () => {
  const source = await loader_key_resolver_source()

  assert.match(source, /local __consumed_script_key = __entry_user_key/)
  assert.match(source, /__entry_user_key\s+= nil/)
  assert.match(source, /if __consumed_script_key == nil then __consumed_script_key = __try_env\(_G\) end/)
  assert.ok(
    source.indexOf('local __consumed_script_key = __entry_user_key') < source.indexOf('__try_env(_G)'),
    'private key capture must precede every legacy lookup',
  )
})

test('loader clears the consumed key from every supported legacy environment', async () => {
  const source = await loader_key_resolver_source()

  assert.match(source, /stdlib\.pcall\(rawset, __env_tbl, 'script_key', nil\)/)
  assert.match(source, /stdlib\.pcall\(getgenv\)/)
  assert.match(source, /stdlib\.pcall\(getfenv, 0\)/)
  assert.match(source, /stdlib\.pcall\(getfenv, 1\)/)
  assert.match(source, /stdlib\.pcall\(getrenv\)/)
  assert.match(source, /stdlib\.pcall\(getsenv\)/)
  assert.match(source, /stdlib\.pcall\(function\(\) script_key = nil end\)/)
})

test('loader rejects non-alphanumeric key shapes before authentication', async () => {
  const source = await loader_key_resolver_source()

  assert.match(source, /stdlib\.string\.match\(__candidate, '\^\[a-zA-Z0-9\]\+\$'\) ~= nil/)
  assert.match(source, /elseif not __valid_key_shape\(user_key\) then/)
  assert.ok(
    source.indexOf('__valid_key_shape(user_key)') < source.indexOf("lua_aegis.dev.log('key', 'mode=whitelist, script_key resolved')"),
    'key shape must be accepted before the resolver reports success',
  )
})

test('loader claims LH2 once and refuses a malformed bridge downgrade', async () => {
  const source = await loader_key_resolver_source()

  assert.match(source, /stdlib\.string\.sub\(__entry_loader_handoff, 1, 4\) == 'LH2\.'/)
  assert.match(source, /lua_aegis\._bs_handoff_open\(__handoff_token, config\.script_uuid\)/)
  assert.match(source, /SDK loader handoff verification failed/)
  assert.match(source, /__consumed_script_key = false/)
})

test('loader checks bootstrap age with synchronized time before key resolution', async () => {
  const loader     = await readFile(resolve(process.cwd(), 'core/loader/loader.template.lua'), 'utf8')
  const run_start  = loader.indexOf('lua_aegis.bootstrapper.run = function()')
  const run_end    = loader.indexOf('local __preload_started = false', run_start)

  assert.ok(run_start >= 0 && run_end > run_start)
  const run        = loader.slice(run_start, run_end)
  const validate   = run.indexOf('if not __sealed_validate_bsdata(ctx)')
  const sync       = run.indexOf("__mcp_checkpoint('node_sync_join_started')")
  const age        = run.indexOf('local __bootstrap_timestamp = ctx.bootstrap_timestamp or 0')
  const resume     = run.indexOf('if __resume then')
  const resolve_at = run.indexOf('__sealed_resolve_user_key(ctx)')

  assert.ok(validate >= 0 && sync > validate && age > sync)
  assert.ok(resume > age && resolve_at > resume)
  assert.match(run, /if ctx\.sync_done == false then[\s\S]+?if ctx\.sync_done == false or ctx\.transport_poisoned then/)
  assert.equal(loader.match(/__mcp_checkpoint\('node_sync_join_started'\)/g)?.length, 1)
  assert.equal(loader.match(/__mcp_checkpoint\('node_sync_join_ready'\)/g)?.length, 1)
})

test('both outdated-loader self-heal paths reuse the opaque handoff', async () => {
  const source = await readFile(resolve(process.cwd(), 'core/loader/loader.template.lua'), 'utf8')
  const calls  = source.match(/__run_fresh_loader\(ctx, __fresh_fn\)/g) ?? []

  assert.equal(calls.length, 2)
  assert.doesNotMatch(source, /__fresh_fn\(user_key\)/)
  assert.doesNotMatch(source, /fresh_fn\(ctx\.user_key\)/)
})
