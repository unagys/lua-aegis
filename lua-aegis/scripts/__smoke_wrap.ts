// - smoke test for wrap_script_static + validate_wrapped. throwaway — delete after verifying. - \\

import { wrap_script_static, __wrap_header_lines } from '../core/loader/wrap_script'
import { validate_wrapped }                          from '../core/loader/validate_wrapped'

let __ok = 0
let __fail = 0

function __assert(cond: boolean, label: string) {
  if (cond) { __ok++  ; console.log(`[OK]   ${label}`) }
  else      { __fail++; console.error(`[FAIL] ${label}`) }
}

// !!! wrap header invariant !!! \\

const { wrapped: empty_wrapped } = wrap_script_static('')
const empty_lines                = empty_wrapped.split('\n')
__assert(empty_lines.length === __wrap_header_lines + 1, `header has ${__wrap_header_lines} lines (got ${empty_lines.length - 1} non-empty + 1 trailing)`)

// !!! A1: simple script !!! \\

const a1                       = 'print("hello world")'
const { wrapped: a1_wrapped }  = wrap_script_static(a1)
const a1_validation            = validate_wrapped(a1_wrapped, a1)
__assert(a1_validation.ok === true, 'A1 simple script validates')

// !!! A2: script with a function !!! \\

const a2 = `local function greet(name)
    return "hi " .. name
end

print(greet("world"))`
const { wrapped: a2_wrapped } = wrap_script_static(a2)
__assert(validate_wrapped(a2_wrapped, a2).ok === true, 'A2 function script validates')

// !!! A3: long-bracket string !!! \\

const a3 = `local html = [[
<div>hello</div>
]]
print(html)`
const { wrapped: a3_wrapped } = wrap_script_static(a3)
__assert(validate_wrapped(a3_wrapped, a3).ok === true, 'A3 long-bracket string validates')

// !!! B1: stray end (the output:5553 case) !!! \\

const b1 = `print("hello")
end`
const { wrapped: b1_wrapped } = wrap_script_static(b1)
const b1_result               = validate_wrapped(b1_wrapped, b1)
__assert(b1_result.ok === false, 'B1 stray end rejected')
if (!b1_result.ok) {
  __assert(b1_result.user_source_line === 2, `B1 user_source_line=2 (got ${b1_result.user_source_line})`)
  console.log(`        message: ${b1_result.message}`)
  console.log(`        context:\n${b1_result.context.split('\n').map(l => '          ' + l).join('\n')}`)
}

// !!! B2: unclosed string !!! \\

const b2 = `print("hello
print("world")`
const { wrapped: b2_wrapped } = wrap_script_static(b2)
__assert(validate_wrapped(b2_wrapped, b2).ok === false, 'B2 unclosed string rejected')

// !!! B3: unclosed long comment !!! \\

const b3 = `--[[
unclosed comment
print("hello")`
const { wrapped: b3_wrapped } = wrap_script_static(b3)
__assert(validate_wrapped(b3_wrapped, b3).ok === false, 'B3 unclosed long comment rejected')

// !!! B4: unbalanced function !!! \\

const b4 = `local function foo()
    return 1
print("done")`
const { wrapped: b4_wrapped } = wrap_script_static(b4)
__assert(validate_wrapped(b4_wrapped, b4).ok === false, 'B4 unbalanced function rejected')

// !!! injection_id stable per-call but different per-script !!! \\

const ids = new Set<string>()
for (let i = 0; i < 10; i++) {
  ids.add(wrap_script_static('print("x")').injection_id)
}
__assert(ids.size > 1, `injection_id randomized across calls (got ${ids.size} unique)`)

console.log('')
console.log(`[SMOKE] ${__ok} ok, ${__fail} failed`)
process.exit(__fail === 0 ? 0 : 1)
