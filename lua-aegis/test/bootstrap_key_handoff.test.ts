import assert                               from 'node:assert/strict'
import test                                 from 'node:test'
import { execFile }                         from 'node:child_process'
import { createHmac }                       from 'node:crypto'
import { access, mkdtemp, rm, writeFile }   from 'node:fs/promises'
import { tmpdir }                           from 'node:os'
import { join }                             from 'node:path'
import { promisify }                        from 'node:util'
import * as luaparse                        from 'luaparse'
import { build_bootstrap }                  from '@core/loader/build_bootstrap'
import { ak1_decrypt }                      from '@core/crypto/ak1'
import { env, req_secret }                  from '@/lib/env'

const __exec_file       = promisify(execFile)
const __luau_candidates = [process.env.LUAU_BIN, '/opt/homebrew/bin/luau', '/usr/local/bin/luau']
  .filter((value): value is string => typeof value === 'string' && value.length > 0)

function bootstrap_source(dev_token?: string): string {

  return build_bootstrap({
    script_uuid       : '11111111-1111-4111-8111-111111111111',
    project_id        : '22222222-2222-4222-8222-222222222222',
    app_url           : env.loader_url,
    version           : '1',
    heartbeat_interval: 20,
    flags_src         : {
      ffa_mode       : false,
      dev_consoles   : false,
      heartbeat      : true,
      fast_mode      : false,
      auto_sec_update: true,
      cacheable      : true,
      deferred_body  : false,
    },
    dev_token,
  })

}

async function find_luau(): Promise<string | null> {

  for (const candidate of __luau_candidates) {
    try {
      await access(candidate)
      return candidate
    } catch {
      continue
    }
  }
  return null

}

function private_key_variables(source: string): { outer: string; inner: string } {

  const matches = [...source.matchAll(/local (_[0-9a-f]+)=select\(1,\.\.\.\)/g)]
  assert.equal(matches.length, 2, 'bootstrap must capture the key at exactly two private boundaries')
  return { outer: matches[0][1], inner: matches[1][1] }

}

test('bootstrap forwards a private key through wrapper, cache, fetch, and development paths', () => {

  const source         = bootstrap_source()
  const dev_source     = bootstrap_source('dev-token-fixture')
  const normal_keys    = private_key_variables(source)
  const dev_keys       = private_key_variables(dev_source)
  const normal_handoffs = source.match(new RegExp(`return _[0-9a-f]+\\(_[0-9a-f]+,${normal_keys.inner}\\)`, 'g')) ?? []
  const dev_handoffs    = dev_source.match(new RegExp(`return _[0-9a-f]+\\(_[0-9a-f]+,${dev_keys.inner}\\)`, 'g')) ?? []

  assert.doesNotThrow(() => luaparse.parse(source, { luaVersion: '5.3' }))
  assert.doesNotThrow(() => luaparse.parse(dev_source, { luaVersion: '5.3' }))
  assert.match(source, new RegExp(`end\\)\\(${normal_keys.outer}\\)$`))
  assert.match(dev_source, new RegExp(`end\\)\\(${dev_keys.outer}\\)$`))
  assert.equal(normal_handoffs.length, 2, 'normal bootstrap must cover cache and fresh fetch')
  assert.equal(dev_handoffs.length, 1, 'development bootstrap must cover its fresh fetch')

})

test('development bootstrap carries only an encrypted staged token trailer', () => {

  const __token      = 'stage-bound-token-fixture'
  const __normal     = bootstrap_source()
  const __development = bootstrap_source(__token)
  const __match      = __development.match(/,__dt="([^"]+)"/)

  assert.ok(__match, 'development bootstrap must carry the encrypted token trailer')
  assert.doesNotMatch(__development, new RegExp(__token))
  assert.doesNotMatch(__normal, /,__dt=/)

  const __secret     = req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')
  const __cipher_key = createHmac('sha256', __secret).update('bsdata-cipher-v1').digest('hex')
  assert.equal(ak1_decrypt(__match[1], __cipher_key), __token)

})

test('development bootstrap fetches the token-bound development route at runtime', async (context) => {

  const __luau = await find_luau()
  if (!__luau) {
    context.skip('Luau CLI is not installed')
    return
  }

  const __token  = 'stage.bound.token.fixture'
  const __source = bootstrap_source(__token)
  const __script = `
local __bootstrap_source = [====[${__source}]====]
local __payload = "local value = select(1, ...); return value\\n" .. string.rep("-- filler\\n", 260)
local __shared_env = {}

getgenv = function() return __shared_env end
game = {}
function game:GetService(name)
    assert(name == "HttpService")
    return { GenerateGUID = function() return "11111111-2222-4333-8444-555555555555" end }
end
function game:HttpGet(url)
    __fetched_url = url
    return __payload
end

local __key = string.rep("A", 32)
assert(assert(loadstring(__bootstrap_source))(__key) == __key)
assert(__fetched_url == "${env.loader_url}/scripts/v4/req/luaegisdev.luau?t=${__token}")
print("bootstrap-development-route-ok")
`

  const __temp_dir = await mkdtemp(join(tmpdir(), 'lua-aegis-bootstrap-dev-'))
  const __path     = join(__temp_dir, 'bootstrap_development_route.luau')
  try {
    await writeFile(__path, __script, 'utf8')
    const { stdout } = await __exec_file(__luau, [__path], { timeout: 30_000 })
    assert.match(stdout, /bootstrap-development-route-ok/)
  } finally {
    await rm(__temp_dir, { recursive: true, force: true })
  }

})

test('bootstrap legacy bridge captures and clears executor key environments', () => {

  const source = bootstrap_source()

  assert.match(source, /type\(getgenv\)=="function"/)
  assert.match(source, /pcall\(getfenv,0\)/)
  assert.match(source, /pcall\(getfenv,1\)/)
  assert.match(source, /pcall\(function\(\)return script_key end\)/)
  assert.match(source, /pcall\(rawset,e,_[0-9a-f]+,nil\)/)
  assert.match(source, /pcall\(function\(\)script_key=nil end\)/)

})

test('bootstrap private and legacy handoffs execute across fresh and warm paths', async (context) => {

  const __luau = await find_luau()
  if (!__luau) {
    context.skip('Luau CLI is not installed')
    return
  }

  const __source       = bootstrap_source()
  const __digest_match = __source.match(/;local _[0-9a-f]+="([0-9a-f]{64})";local _[0-9a-f]+=function/)
  assert.ok(__digest_match, 'served artifact digest marker was not found')
  const __digest = __digest_match[1]
  const __script = `
local __bootstrap_source = [====[${__source}]====]
local __payload = "local value = select(1, ...); __received_key = value or '__nil__'; return value\\n" .. string.rep("-- filler\\n", 260)
local __bridge_payload = "local bs = _7sync or _bsdata0; local n = bs and bs.__lhn; local value = n and (rawget(_G, n) or rawget(getgenv(), n)); if n then pcall(rawset, _G, n, nil); rawset(getgenv(), n, nil); bs.__lhn = nil end; __received_key = value or '__nil__'; return value\\n" .. string.rep("-- filler\\n", 260)
local __key_a = string.rep("A", 32)
local __key_b = string.rep("B", 32)
local __handoff = "LH2." .. string.rep("T", 60)
local __shared_env = {}

getgenv = function() return __shared_env end
game = {}
local __fetch_count = 0
function game:GetService(name)
    assert(name == "HttpService")
    return { GenerateGUID = function() return "11111111-2222-4333-8444-555555555555" end }
end
function game:HttpGet(url)
    __fetch_count += 1
    return __payload
end

__received_key = "__unset__"
__payload = __bridge_payload
assert(assert(loadstring(__bootstrap_source))(__handoff) == __handoff)
assert(__received_key == __handoff)
assert((_7sync or _bsdata0).__lhn == nil)
__payload = "local value = select(1, ...); __received_key = value or '__nil__'; return value\\n" .. string.rep("-- filler\\n", 260)

__received_key = "__unset__"
assert(assert(loadstring(__bootstrap_source))(__key_a) == __key_a)
assert(__received_key == __key_a)

script_key = __key_b
__received_key = "__unset__"
assert(assert(loadstring(__bootstrap_source))("malformed") == "malformed")
assert(__received_key == "malformed")
assert(script_key == nil)

script_key = __key_b
__received_key = "__unset__"
assert(assert(loadstring(__bootstrap_source))() == __key_b)
assert(__received_key == __key_b)
assert(script_key == nil)

__shared_env.script_key = __key_a
__received_key = "__unset__"
assert(assert(loadstring(__bootstrap_source))() == __key_a)
assert(__received_key == __key_a)
assert(__shared_env.script_key == nil)

local __fresh_fetches = __fetch_count
readfile = function(path) return __payload end
crypt = { hash = function(...) return "${__digest}" end }
__received_key = "__unset__"
assert(assert(loadstring(__bootstrap_source))(__key_b) == __key_b)
assert(__received_key == __key_b)
assert(__fetch_count == __fresh_fetches)

print("bootstrap-key-handoff-ok")
`

  const __temp_dir = await mkdtemp(join(tmpdir(), 'lua-aegis-bootstrap-'))
  const __path     = join(__temp_dir, 'bootstrap_key_handoff.luau')
  try {
    await writeFile(__path, __script, 'utf8')
    const { stdout } = await __exec_file(__luau, [__path], { timeout: 30_000 })
    assert.match(stdout, /bootstrap-key-handoff-ok/)
  } finally {
    await rm(__temp_dir, { recursive: true, force: true })
  }

})

test('Potassium public bootstrap bypasses executor cache and native hashing', async (context) => {

  const __luau = await find_luau()
  if (!__luau) {
    context.skip('Luau CLI is not installed')
    return
  }

  const __source = bootstrap_source()
  const __script = `
local __bootstrap_source = [====[${__source}]====]
local __bridge_payload = "local bs = _7sync or _bsdata0; local n = bs and bs.__lhn; __bridge_name = n; __received_key = n and (rawget(_G, n) or rawget(getgenv(), n)) or '__nil__'; return __received_key\\n" .. string.rep("-- filler\\n", 260)
local __handoff = "LH2." .. string.rep("T", 60)
local __shared_env = {}
local __fetch_count = 0
local __cache_call_count = 0
local __hash_call_count = 0

getgenv = function() return __shared_env end
identifyexecutor = function() return "Potassium" end
readfile = function() __cache_call_count += 1; error("readfile must not run") end
writefile = function() __cache_call_count += 1; error("writefile must not run") end
makefolder = function() __cache_call_count += 1; error("makefolder must not run") end
isfolder = function() __cache_call_count += 1; error("isfolder must not run") end
crypt = { hash = function() __hash_call_count += 1; error("hash must not run") end }
game = {}
function game:GetService(name)
    assert(name == "HttpService")
    return { GenerateGUID = function() return "11111111-2222-4333-8444-555555555555" end }
end
function game:HttpGet(url)
    __fetch_count += 1
    return __bridge_payload
end

assert(assert(loadstring(__bootstrap_source))(__handoff) == __handoff)
assert(__received_key == __handoff)
assert(__fetch_count == 1)
assert(__cache_call_count == 0)
assert(__hash_call_count == 0)
assert(type(__bridge_name) == "string")
assert(rawget(_G, __bridge_name) == nil)
assert(rawget(__shared_env, __bridge_name) == nil)
assert((_7sync or _bsdata0).__lhn == nil)
print("bootstrap-potassium-network-only-ok")
`

  const __temp_dir = await mkdtemp(join(tmpdir(), 'lua-aegis-bootstrap-potassium-'))
  const __path     = join(__temp_dir, 'bootstrap_potassium_network_only.luau')
  try {
    await writeFile(__path, __script, 'utf8')
    const { stdout } = await __exec_file(__luau, [__path], { timeout: 5_000 })
    assert.match(stdout, /bootstrap-potassium-network-only-ok/)
  } finally {
    await rm(__temp_dir, { recursive: true, force: true })
  }

})
