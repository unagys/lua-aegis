import assert                               from 'node:assert/strict'
import test                                 from 'node:test'
import { execFile }                         from 'node:child_process'
import { access, mkdtemp, readFile, rm,
         writeFile }                        from 'node:fs/promises'
import { tmpdir }                           from 'node:os'
import { join, resolve }                    from 'node:path'
import { promisify }                        from 'node:util'
import * as luaparse                        from 'luaparse'

const __exec_file       = promisify(execFile)
const __sdk_source_path = resolve(process.cwd(), 'core/loader/sdk_library.lua')
const __luau_candidates = [process.env.LUAU_BIN, '/opt/homebrew/bin/luau', '/usr/local/bin/luau']
  .filter((value): value is string => typeof value === 'string' && value.length > 0)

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

test('SDK retains only a valid script-bound capsule and consumes it before loader fetch', async () => {

  const source = await readFile(__sdk_source_path, 'utf8')

  assert.doesNotThrow(() => luaparse.parse(source, { luaVersion: '5.1' }))
  assert.match(source, /__result\.code == "KEY_VALID"/)
  assert.match(source, /__validated_script_id = __clean_sid/)
  assert.match(source, /__this_generation == __key_check_generation/)
  assert.match(source, /__validated_handoff\s+= nil/)
  assert.match(source, /__load_in_flight\s+= true/)
  assert.match(source, /return __loader\(__handoff_value\)/)
  assert.match(source, /api\.load_script requires a validated key/)
  assert.match(source, /Secure loader handoff is unavailable/)
  assert.doesNotMatch(source, /__validated_key/)
  assert.doesNotMatch(source, /script_key\s*=\s*__clean_key/)

})

test('SDK private key state passes runtime race, clearing, and single-flight checks', async (context) => {

  const __luau = await find_luau()
  if (!__luau) {
    context.skip('Luau CLI is not installed')
    return
  }

  const __source = await readFile(__sdk_source_path, 'utf8')
  const __script = `
newcclosure = function(fn) return fn end
cloneref = function(value) return value end

local __next_code = "KEY_VALID"
local __handoff = "LH2." .. string.rep("T", 60)
local __http_service = {}
function __http_service:JSONDecode(body)
    if body == "sync" then return { st = os.time(), nodes = {} } end
    return { data = { code = body, message = body, loader_handoff = body == "KEY_VALID" and __handoff or nil } }
end

game = {}
function game:GetService(name)
    assert(name == "HttpService")
    return __http_service
end

__captured_loader_key = "__unset__"
local __fetch_yields = false
local __check_yields = false
local __auth_request_count = 0
function game:HttpGet(url)
    assert(string.find(url, "/scripts/v4/loaders/", 1, true))
    if __fetch_yields then coroutine.yield("fetching") end
    return "local value = select(1, ...); __captured_loader_key = value or '__nil__'; return value"
end

request = function(options)
    if string.find(options.Url, "/server/sync", 1, true) then return { Body = "sync" } end
    __auth_request_count += 1
    local __code = __next_code
    if __check_yields then
        __check_yields = false
        coroutine.yield("checking")
    end
    return { Body = __code }
end

local api = assert(loadstring([====[${__source}]====]))()
local key_a = string.rep("A", 32)
local key_b = string.rep("B", 32)

api.script_id = "11111111-1111-4111-8111-111111111111"
assert(api.check_key("malformed").code == "KEY_INCORRECT")
assert(__auth_request_count == 0)
assert(api.check_key(key_a).code == "KEY_VALID")
assert(script_key == nil)
assert(api.load_script() == __handoff)
assert(__captured_loader_key == __handoff)

__captured_loader_key = "__unset__"
assert(not pcall(api.load_script))
assert(__captured_loader_key == "__unset__")

assert(api.check_key(key_a).code == "KEY_VALID")
__next_code = "KEY_INCORRECT"
assert(api.check_key(key_b).code == "KEY_INCORRECT")
__captured_loader_key = "__unset__"
assert(not pcall(api.load_script))
assert(__captured_loader_key == "__unset__")

__next_code = "KEY_VALID"
__check_yields = true
local __stale_status = nil
local __check_runner = coroutine.create(function()
    __stale_status = api.check_key(key_a)
end)
local __check_started, __check_stage = coroutine.resume(__check_runner)
assert(__check_started and __check_stage == "checking")
__next_code = "KEY_INCORRECT"
assert(api.check_key(key_b).code == "KEY_INCORRECT")
assert(coroutine.resume(__check_runner))
assert(__stale_status.code == "KEY_VALID")
__captured_loader_key = "__unset__"
assert(not pcall(api.load_script))
assert(__captured_loader_key == "__unset__")

__next_code = "KEY_VALID"
assert(api.check_key(key_a).code == "KEY_VALID")
api.script_id = "22222222-2222-4222-8222-222222222222"
__captured_loader_key = "__unset__"
assert(not pcall(api.load_script))
assert(__captured_loader_key == "__unset__")

assert(api.load_script(key_b) == __handoff)
assert(__captured_loader_key == __handoff)
assert(not pcall(api.load_script, "malformed"))

__check_yields = true
local __checking_result = nil
local __checking_runner = coroutine.create(function()
    __checking_result = api.load_script(key_a)
end)
local __checking_started, __checking_stage = coroutine.resume(__checking_runner)
assert(__checking_started and __checking_stage == "checking")
assert(not pcall(api.load_script, key_b))
assert(coroutine.resume(__checking_runner))
assert(__checking_result == __handoff)

__fetch_yields = true
local __first_result = nil
local __runner = coroutine.create(function()
    __first_result = api.load_script(key_a)
end)
local __started, __stage = coroutine.resume(__runner)
assert(__started and __stage == "fetching")
assert(not pcall(api.load_script, key_b))
__fetch_yields = false
assert(coroutine.resume(__runner))
assert(__first_result == __handoff)
assert(__captured_loader_key == __handoff)

print("sdk-key-handoff-ok")
`

  const __temp_dir = await mkdtemp(join(tmpdir(), 'lua-aegis-sdk-'))
  const __path     = join(__temp_dir, 'sdk_key_handoff.luau')
  try {
    await writeFile(__path, __script, 'utf8')
    const { stdout } = await __exec_file(__luau, [__path], { timeout: 30_000 })
    assert.match(stdout, /sdk-key-handoff-ok/)
  } finally {
    await rm(__temp_dir, { recursive: true, force: true })
  }

})
