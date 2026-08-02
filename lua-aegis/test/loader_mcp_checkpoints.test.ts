import assert                                      from 'node:assert/strict'
import test                                        from 'node:test'
import { execFile }                                from 'node:child_process'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir }                                  from 'node:os'
import { join }                                    from 'node:path'
import { promisify }                               from 'node:util'

const __exec_file       = promisify(execFile)
const __template_path   = join(process.cwd(), 'core', 'loader', 'loader.template.lua')
const __luau_candidates = [process.env.LUAU_BIN, '/opt/homebrew/bin/luau', '/usr/local/bin/luau']
  .filter((value): value is string => typeof value === 'string' && value.length > 0)

async function __find_luau(): Promise<string | null> {

  for (const __candidate of __luau_candidates) {
    try {
      await access(__candidate)
      return __candidate
    } catch {
      continue
    }
  }
  return null

}

async function __checkpoint_source(): Promise<string> {

  const __template  = await readFile(__template_path, 'utf8')
  const __start    = __template.indexOf('local __mcp_checkpoint_enabled = false')
  const __last     = "__mcp_checkpoint('loader_entry')"
  const __end      = __template.indexOf(__last, __start)
  assert.ok(__start >= 0 && __end > __start)
  return __template.slice(__start, __end + __last.length)

}

function __runtime_script(source: string, enabled: boolean, run_id?: string): string {

  const __patched  = source.replace(
    'local __mcp_checkpoint_enabled = false',
    `local __mcp_checkpoint_enabled = ${enabled ? 'true' : 'false'}`,
  )
  const __run_id   = run_id === undefined ? 'nil' : JSON.stringify(run_id)
  const __expected = enabled && run_id !== undefined
    && /^(production|staged)-[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(run_id)
    ? 2
    : 0

  return `
local __logs = {}
local __getgenv_calls = 0
local __shared = { __lua_aegis_production_mcp_run_id = ${__run_id} }
getgenv = function()
    __getgenv_calls += 1
    return __shared
end
print = function()
    error('checkpoint print must not run synchronously')
end
task = {
    spawn = function(__fn, __message)
        assert(__fn == print)
        __logs[#__logs + 1] = __message
    end,
}
${__patched}
__mcp_checkpoint('config_ready')
assert(__getgenv_calls == ${enabled ? 1 : 0})
assert(#__logs == ${__expected})
if #__logs == 2 then
    assert(__logs[1] == '[LUA_AEGIS_LOADER_CHECKPOINT] run=' .. ${__run_id} .. ' stage=loader_entry')
    assert(__logs[2] == '[LUA_AEGIS_LOADER_CHECKPOINT] run=' .. ${__run_id} .. ' stage=config_ready')
end
`

}

test('loader MCP checkpoints are disabled by default and accept only strict run UUIDs', async (context) => {

  const __luau = await __find_luau()
  if (!__luau) {
    assert.notEqual(process.env.CI, 'true', 'Luau CLI is required for checkpoint tests in CI')
    context.skip('Luau CLI is not installed')
    return
  }

  const __source = await __checkpoint_source()
  const __cases: Array<[boolean, string | undefined]> = [
    [false, 'production-11111111-2222-4333-8444-555555555555'],
    [true, undefined],
    [true, 'production-11111111-2222-4333-8444-555555555555'],
    [true, 'staged-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'],
    [true, 'production-11111111-2222-0333-8444-555555555555'],
    [true, 'production-11111111-2222-4333-7444-555555555555'],
    [true, 'production--1111111-2222-4333-8444-555555555555'],
    [true, 'production-11111111-2222-4333-8444-55555555555A'],
    [true, 'customer-11111111-2222-4333-8444-555555555555'],
  ]

  const __temp_dir = await mkdtemp(join(tmpdir(), 'lua-aegis-mcp-checkpoint-'))
  try {
    for (let __index = 0; __index < __cases.length; __index += 1) {
      const [__enabled, __run_id] = __cases[__index]
      const __path = join(__temp_dir, `checkpoint_${__index}.luau`)
      await writeFile(__path, __runtime_script(__source, __enabled, __run_id), 'utf8')
      await __exec_file(__luau, [__path], { timeout: 5_000 })
    }
  } finally {
    await rm(__temp_dir, { recursive: true, force: true })
  }

})
