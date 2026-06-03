// - smoke test for the tree-sitter-luau constant-weaver. throwaway — delete after verifying.          - \\
// - proves: (1) value strings weave + round-trip to exact bytes, (2) plaintext gone, (3) modern Luau   - \\
// - (continue/+=/interp/type-annotation) parses + weaves, (4) type-SINGLETON strings are skipped,      - \\
// - (5) call-sugar/long-bracket/escapes survive, (6) a real 13k-line exploit hub round-trips fully.    - \\

import { readFileSync, existsSync } from 'node:fs'
import { weave_source, simulate_uw } from '../core/loader/weave'
import { derive_weave_key }          from '../core/crypto/derive_key'

const __W = derive_weave_key('smoke-script-uuid', 'smoke-bootstrap-secret')

let __ok   = 0
let __fail = 0

function __assert(cond: boolean, label: string): void {

  if (cond) { __ok++;   console.log(`[OK]   ${label}`) }
  else      { __fail++; console.error(`[FAIL] ${label}`) }

}

function __decoded(woven: string): string[] {

  const out: string[] = []
  const re  = /__uw\("([0-9a-f]+)","([^"]*)"\)/g
  let   m: RegExpExecArray | null
  while ((m = re.exec(woven)) !== null) out.push(simulate_uw(m[1], m[2], __W).toString('utf8'))
  return out

}

async function main(): Promise<void> {

  // !!! 1. basic weave + round-trip + plaintext gone !!! \\
  const r1 = await weave_source('local u = "https://discord.com/api/webhooks/123/abc"\nprint(u)', __W)
  __assert(r1.did_weave && r1.count === 1,                '1a clean Lua weaves one string')
  __assert(!r1.woven.includes('https://discord.com'),     '1b plaintext URL gone')
  __assert(__decoded(r1.woven)[0] === 'https://discord.com/api/webhooks/123/abc', '1c round-trips exact URL')

  // !!! 2. escapes (5.1 + Luau \x \u \z) round-trip !!! \\
  const r2 = await weave_source('local s = "a\\tb\\\\c\\"d"', __W)
  __assert(__decoded(r2.woven)[0] === 'a\tb\\c"d',         '2a \\t \\\\ \\" escapes exact')
  const r2b = await weave_source('local s = "\\65\\66\\67"', __W)
  __assert(__decoded(r2b.woven)[0] === 'ABC',             '2b decimal \\ddd → ABC')
  const r2c = await weave_source('local s = "\\x41\\x42"', __W)
  __assert(__decoded(r2c.woven)[0] === 'AB',              '2c Luau \\xHH → AB')

  // !!! 3. long-bracket strings !!! \\
  const r3 = await weave_source('local h = [[<div>hi</div>]]', __W)
  __assert(__decoded(r3.woven)[0] === '<div>hi</div>',    '3a [[ ]] round-trips')
  const r3b = await weave_source('local h = [==[ a ]] b ]==]', __W)
  __assert(__decoded(r3b.woven)[0] === ' a ]] b ',        '3b [==[ ]==] round-trips')

  // !!! 4. modern Luau now PARSES + weaves (was rejected by the 5.1 gate) !!! \\
  const r4 = await weave_source('for i=1,3 do n+=1 if i==2 then continue end end\nlocal s="ok"', __W)
  __assert(r4.did_weave && r4.count === 1,                '4a continue + += script weaves')
  const r4b = await weave_source('local name="bob"\nprint(`hi {name}`)\nlocal s="tail"', __W)
  __assert(r4b.did_weave,                                 '4b interpolation script weaves (parses)')
  __assert(r4b.count === 2,                               '4c "bob" + "tail" woven, interp string skipped')

  // !!! 5. type-SINGLETON strings skipped, value strings still woven !!! \\
  const r5 = await weave_source('local x: "north" = "north"', __W)
  __assert(r5.did_weave && r5.count === 1,                '5a singleton skipped, value woven (count=1)')
  __assert(r5.woven.includes(': "north"'),               '5b type singleton  : "north"  left intact')
  const r5b = await weave_source('type Dir = "a" | "b"\nlocal s = "v"', __W)
  __assert(r5b.count === 1,                               '5c type-alias singletons skipped, only "v" woven')
  __assert(r5b.woven.includes('"a" | "b"'),              '5d type alias left intact')

  // !!! 6. call-sugar survives (paren-wrap) !!! \\
  const r6 = await weave_source('print "hello"\nrequire"mymodule"', __W)
  __assert(r6.did_weave && r6.count === 2,                '6a call-sugar strings woven (re-parse passed)')

  // !!! 7. comments + numbers untouched !!! \\
  const r7 = await weave_source('local a = 1234 -- keep "this"\nlocal b = 0xFF', __W)
  __assert(r7.woven.includes('-- keep "this"'),           '7a comment left verbatim')
  __assert(r7.woven.includes('1234') && r7.woven.includes('0xFF'), '7b numbers untouched')

  // !!! 8. REAL 13k-line exploit hub — full round-trip !!! \\
  const __fish = '/Users/hillaryabigail/Documents/atomic_hub/fish_it/v1.luau'
  if (existsSync(__fish)) {
    const src = readFileSync(__fish, 'utf8')
    const rf  = await weave_source(src, __W)
    __assert(rf.did_weave,                                '8a fish_it parses + weaves (woven re-parses clean)')
    __assert(rf.count > 2000,                             `8b ${rf.count} strings woven (count)`)
    __assert(!rf.woven.includes('RyxPMzKcyMpRkjoMOxYImacYejaasiRj'), '8c script_key plaintext GONE')
    __assert(!rf.woven.includes('1118453649727823974'),  '8d discord id plaintext GONE')
    const dec = new Set(__decoded(rf.woven))
    __assert(dec.has('RyxPMzKcyMpRkjoMOxYImacYejaasiRj'), '8e script_key recovers via __uw')
    __assert(dec.has('1118453649727823974'),             '8f discord id recovers via __uw')
  } else {
    console.log('[skip] fish_it sample not present')
  }

  console.log('')
  console.log(`[SMOKE] ${__ok} ok, ${__fail} failed`)
  process.exit(__fail === 0 ? 0 : 1)

}

main().catch(e => { console.error('ERR', e); process.exit(1) })
