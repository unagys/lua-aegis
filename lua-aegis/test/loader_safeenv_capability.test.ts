import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import { readFileSync }          from 'node:fs'
import { resolve }               from 'node:path'

const __source = readFileSync(
  resolve(process.cwd(), 'core/loader/loader.template.lua'),
  'utf8',
)

test('loader enforces safeenv only after a verified canary round trip', () => {

  const __probe_start = __source.indexOf('local __sealed_getsafeenv = nil')
  const __probe_end   = __source.indexOf('local __sealed_isfunctionhooked_hash', __probe_start)
  const __check_start = __source.indexOf("return false, 'safeenv_flipped'")

  assert.ok(__probe_start >= 0, 'safeenv capability probe must exist')
  assert.ok(__probe_end > __probe_start, 'safeenv capability probe must finish before snapshots')
  assert.match(
    __source.slice(__probe_start, __probe_end),
    /if __set_ok and __get_ok and __on == true then/,
  )
  assert.ok(__check_start > __probe_end, 'anti-tamper must consume the verified getter later')
  assert.match(__source, /stdlib\.pcall\(__sealed_getsafeenv\)/)
  assert.doesNotMatch(__source, /stdlib\.pcall\(__dbg\.getsafeenv\)/)

})
