// - constant-weaver — rewrites a script's STRING literals into `(__uw("salt","ct"))` calls whose      - \\
// - plaintext only comes back when the runtime shim is fed the per-session key W. a dumped / env-logged - \\
// - copy without a live `/start` (no W) decodes garbage → can't run offline. this is the C1.a lever.    - \\
// -                                                                                                       - \\
// - SAFETY (never break a customer script):                                                              - \\
// -   1. tree-sitter-luau parse — full Luau grammar (continue, +=, interpolation, type annotations all  - \\
// -      parse). a script tree-sitter can't parse cleanly (hasError) is left un-woven (obf_weave=false   - \\
// -      → "Need Update" badge). this is the never-break gate.                                           - \\
// -   2. value-only targeting — only `string` nodes in VALUE position are woven. a string-singleton TYPE - \\
// -      (`local x: "foo"`, `type T = "a"|"b"`) parses as `(literal_type (string ...))`, so its parent  - \\
// -      is `literal_type` → SKIPPED. interpolation strings (backtick) are skipped in v1.                - \\
// -   3. paren-wrap — `"x"` → `(__uw(..))`. a `(exp)` is a valid primary expression EVERYWHERE a string  - \\
// -      literal is, incl. call-sugar `f"x"` → `f(__uw(..))`. so the rewrite never changes grammar.      - \\
// -   4. per-literal decode guard — a literal whose escapes we can't decode exactly is left raw.         - \\
// -   5. re-parse the woven output with tree-sitter — if it now hasError, revert entirely.               - \\
// -                                                                                                       - \\
// - v1 weaves STRING literals only (where URLs / keys / webhooks / messages live). numbers + backtick    - \\
// - interpolation are left untouched (safe) — a follow-up.                                               - \\

import { createHmac, randomBytes } from 'node:crypto'
import { join }                    from 'node:path'
import { Parser, Language }        from 'web-tree-sitter'

export interface weave_result {
  woven      : string    // - woven source (or the original verbatim when not weavable) - \\
  did_weave  : boolean   // - true = tree-sitter parsed it cleanly and the weave pass ran (obf_weave) - \\
  count      : number    // - string literals actually rewritten - \\
  total      : number    // - value string literals seen (weave candidates) - \\
  reason    ?: string    // - why weaving was skipped (when did_weave=false) - \\
}

// - sentinel plaintext for the wrapper's W-validity check. baked into the wrapper as a known answer; - \\
// - the wrapper runs `__uw(sentinel) == this` → mismatch (no/wrong W) → kick. the value isn't secret  - \\
// - (it's right there in the wrapper) — the security is W, which the attacker can't reproduce offline. - \\
const __SENTINEL_PLAINTEXT = 'AEGIS_OK'

/**
 * @description build the per-script sentinel: `__uw(salt, ct)` must decode to __SENTINEL_PLAINTEXT
 *   under the live session's W. the wrapper bakes the check `if __uw(salt,ct) ~= 'AEGIS_OK' then K()`.
 *   deterministic (not heuristic) → a legit session always passes; only an offline/no-W run fails.
 * @param {string} weave_key_hex - 64-char hex weave key W for this script
 * @returns {{ salt: string; ct: string; plaintext: string }} sentinel salt + ct + the expected plaintext
 */
export function make_sentinel(weave_key_hex: string): { salt: string; ct: string; plaintext: string } {

  const { salt, ct } = _weave_bytes(Buffer.from(__SENTINEL_PLAINTEXT, 'utf8'), weave_key_hex)
  return { salt, ct, plaintext: __SENTINEL_PLAINTEXT }

}

// - lazy singletons: web-tree-sitter init + the Luau grammar load happen once per process. - \\
let __luau_parser: Parser | null = null
let __init_promise: Promise<Parser> | null = null

/**
 * @description resolve the prebuilt tree-sitter-luau grammar wasm path from the installed package, so
 *   it works regardless of cwd (and can be added to Next outputFileTracingIncludes for standalone).
 * @returns {string} absolute path to tree-sitter-luau.wasm
 */
function _luau_wasm_path(): string {

  // - resolve at RUNTIME from cwd/node_modules — NOT require.resolve(): the Next bundler rewrites a    - \\
  // - require.resolve() call into a NUMERIC webpack module id, so dirname()/join() received a number   - \\
  // - and threw "path must be string" → 500 on every weave. plain process.cwd()+join has no resolve,   - \\
  // - so the bundler can't touch it. the server runs from the repo root (non-standalone) with          - \\
  // - node_modules present, so this path is correct.                                                    - \\
  return join(process.cwd(), 'node_modules', 'tree-sitter-luau', 'tree-sitter-luau.wasm')

}

/**
 * @description init web-tree-sitter + load the Luau grammar once, returning a ready parser. exported so
 *   preinit_extract.ts reuses the SAME singleton (one WASM init per process — KISS/DRY).
 * @returns {Promise<Parser>} a Luau-configured tree-sitter parser (shared singleton)
 */
export async function get_luau_parser(): Promise<Parser> {

  if (__luau_parser) return __luau_parser
  if (!__init_promise) {
    __init_promise = (async () => {
      await Parser.init()
      const lang   = await Language.load(_luau_wasm_path())
      const parser = new Parser()
      parser.setLanguage(lang)
      __luau_parser = parser
      return parser
    })()
  }
  return __init_promise

}

/**
 * @description derive a `len`-byte keystream from the weave key W and a per-literal salt, by
 *   concatenating HMAC-SHA256(W, `${salt}:${block}`) blocks. the loader-built `__uw` mirrors this via
 *   `hex_to_bytes(lua_aegis.hmac_sha256.hex(W, salt..':'..block))` — same key bytes (64-hex W is
 *   hex-decoded both sides) + same message → byte-identical keystream.
 * @param {string} weave_key_hex - 64-char hex weave key W
 * @param {string} salt_hex      - per-literal salt (hex)
 * @param {number} len           - number of keystream bytes needed
 * @returns {Buffer} keystream bytes
 */
function _keystream(weave_key_hex: string, salt_hex: string, len: number): Buffer {

  const key    = Buffer.from(weave_key_hex, 'hex')
  const chunks: Buffer[] = []
  let   produced = 0
  let   block    = 0
  while (produced < len) {
    const h = createHmac('sha256', key).update(`${salt_hex}:${block}`).digest()
    chunks.push(h)
    produced += h.length
    block++
  }
  return Buffer.concat(chunks).subarray(0, len)

}

/**
 * @description XOR-encrypt literal bytes under W with a fresh random salt.
 * @param {Buffer} bytes         - plaintext literal bytes
 * @param {string} weave_key_hex - 64-char hex weave key W
 * @returns {{ salt: string; ct: string }} salt (hex) + ciphertext (base64url, unpadded)
 */
function _weave_bytes(bytes: Buffer, weave_key_hex: string): { salt: string; ct: string } {

  // - 8-byte (64-bit) salt: kills intra-script keystream reuse. a 4-byte salt collides by birthday  - \\
  // - bound around ~2^16 literals; 8 bytes pushes it past 2^32, far beyond any real script. salt is  - \\
  // - opaque to the loader's __uw (hashed as `salt..':'..block`), so this is byte-compatible — old   - \\
  // - 4-byte-salt scripts still decode; only fresh weaves get the wider salt. takes effect on reweave. - \\
  const salt = randomBytes(8).toString('hex')
  const ks   = _keystream(weave_key_hex, salt, bytes.length)
  const out  = Buffer.alloc(bytes.length)
  for (let i = 0; i < bytes.length; i++) out[i] = bytes[i] ^ ks[i]
  // - base64url (no padding) so it matches the loader's lua_aegis.base64.decode_url, which expects - \\
  // - URL-safe + unpadded (a trailing `=` makes its length-mod-4 padding math strip the wrong bytes). - \\
  return { salt, ct: out.toString('base64url') }

}

/**
 * @description TS mirror of the runtime `__uw` shim — decode a woven literal back to its bytes. used by
 *   the per-literal round-trip self-verify at weave time (and by the smoke test).
 * @param {string} salt          - per-literal salt (hex)
 * @param {string} ct            - ciphertext (base64url, unpadded)
 * @param {string} weave_key_hex - 64-char hex weave key W
 * @returns {Buffer} recovered plaintext bytes
 */
export function simulate_uw(salt: string, ct: string, weave_key_hex: string): Buffer {

  const data = Buffer.from(ct, 'base64url')
  const ks   = _keystream(weave_key_hex, salt, data.length)
  const out  = Buffer.alloc(data.length)
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ ks[i]
  return out

}

/**
 * @description decode a Lua/Luau SHORT string body (delimiters already stripped) to runtime bytes.
 *   handles every Lua 5.1 + Luau escape; an unknown escape returns null so the caller leaves the
 *   literal un-woven (never break).
 * @param {string} body - characters between the quotes
 * @returns {Buffer|null} decoded bytes, or null if an unsupported escape is present
 */
function _decode_short(body: string): Buffer | null {

  const out: number[] = []
  let   i = 0
  while (i < body.length) {
    const c = body[i]
    if (c !== '\\') {
      const cp  = body.codePointAt(i) as number
      const chs = String.fromCodePoint(cp)
      for (const b of Buffer.from(chs, 'utf8')) out.push(b)
      i += chs.length
      continue
    }
    i++
    const e = body[i]
    if (e === undefined) return null
    if (e >= '0' && e <= '9') {
      let ds = ''
      for (let k = 0; k < 3 && body[i] >= '0' && body[i] <= '9'; k++) { ds += body[i]; i++ }
      const v = parseInt(ds, 10)
      if (v > 255) return null
      out.push(v)
      continue
    }
    switch (e) {
      case 'a' : out.push(7);  i++; break
      case 'b' : out.push(8);  i++; break
      case 'f' : out.push(12); i++; break
      case 'n' : out.push(10); i++; break
      case 'r' : out.push(13); i++; break
      case 't' : out.push(9);  i++; break
      case 'v' : out.push(11); i++; break
      case '\\': out.push(92); i++; break
      case '"' : out.push(34); i++; break
      case "'" : out.push(39); i++; break
      case '`' : out.push(96); i++; break
      case '\n': out.push(10); i++; break
      case '\r': out.push(10); i++; if (body[i] === '\n') i++; break
      case 'x' : {
        const h = body.substr(i + 1, 2)
        if (!/^[0-9a-fA-F]{2}$/.test(h)) return null
        out.push(parseInt(h, 16)); i += 3; break
      }
      case 'z' : {
        i++
        while (i < body.length && /\s/.test(body[i])) i++
        break
      }
      case 'u' : {
        if (body[i + 1] !== '{') return null
        const close = body.indexOf('}', i + 2)
        if (close === -1) return null
        const hx = body.slice(i + 2, close)
        if (!/^[0-9a-fA-F]+$/.test(hx)) return null
        const cp = parseInt(hx, 16)
        if (cp > 0x10FFFF) return null
        for (const b of Buffer.from(String.fromCodePoint(cp), 'utf8')) out.push(b)
        i = close + 1
        break
      }
      default  : return null   // - unknown escape → leave this literal un-woven - \\
    }
  }
  return Buffer.from(out)

}

/**
 * @description decode a string-literal node's raw source (incl. delimiters) to runtime bytes. short
 *   strings ('..' / "..") get escape processing; long brackets ([[..]] / [==[..]==]) are raw with a
 *   single leading newline dropped. backtick strings return null (skipped in v1).
 * @param {string} raw - the full literal source incl. delimiters
 * @returns {Buffer|null} decoded bytes, or null if it can't be decoded safely
 */
function _decode_literal(raw: string): Buffer | null {

  if (raw[0] === '"' || raw[0] === "'") {
    if (raw.length < 2) return null
    return _decode_short(raw.slice(1, -1))
  }
  const m = /^\[(=*)\[/.exec(raw)
  if (m) {
    const level = m[1].length
    let inner   = raw.slice(2 + level, raw.length - (2 + level))
    if (inner[0] === '\r') { inner = inner.slice(1); if (inner[0] === '\n') inner = inner.slice(1) }
    else if (inner[0] === '\n') { inner = inner.slice(1) }
    return Buffer.from(inner, 'utf8')
  }
  return null   // - backtick / unrecognized → skip - \\

}

/**
 * @description weave a user script: rewrite its VALUE string literals into `(__uw("salt","ct"))` so
 *   they only decode with the per-session key W. parsed with tree-sitter-luau (full Luau); a script it
 *   can't parse cleanly is returned verbatim with did_weave=false (caller marks it "Need Update").
 * @param {string} source        - raw user Luau source
 * @param {string} weave_key_hex - 64-char hex weave key W for this script
 * @returns {Promise<weave_result>} woven source + flags
 */
export async function weave_source(source: string, weave_key_hex: string): Promise<weave_result> {

  const parser = await get_luau_parser()

  // - parser.parse can THROW ("table index is out of bounds") on some inputs, not just return an     - \\
  // - error tree. treat a throw like an un-parseable script → leave it un-woven (never break).        - \\
  let tree: ReturnType<typeof parser.parse>
  try {
    tree = parser.parse(source)
  } catch {
    return { woven: source, did_weave: false, count: 0, total: 0, reason: 'luau_parse_throw' }
  }
  if (!tree || tree.rootNode.hasError) {
    return { woven: source, did_weave: false, count: 0, total: 0, reason: 'luau_parse_error' }
  }

  // - collect VALUE string nodes (skip type-singletons + interpolation), sorted by position. - \\
  const targets: { start: number; end: number; raw: string }[] = []
  for (const node of tree.rootNode.descendantsOfType('string')) {
    if (node.parent?.type === 'literal_type') continue                                  // - type context - \\
    if (node.text[0] === '`') continue                                                  // - backtick / interp - \\
    if (node.namedChildren.some(c => c?.type === 'interpolation')) continue             // - interp - \\
    // - Luraph `LPH_*` macro arg (e.g. LPH_ENCSTR("x")) MUST stay a single constant literal. weaving  - \\
    // - it into (__uw(..)) makes it a call expr → Luraph rejects the whole build. skip so scripts     - \\
    // - using those macros still obfuscate.                                                            - \\
    if (node.parent?.type === 'arguments') {
      const call   = node.parent.parent
      const callee = call?.type === 'function_call' ? call.namedChild(0) : null
      if (callee?.type === 'identifier' && callee.text.startsWith('LPH_')) continue
    }
    targets.push({ start: node.startIndex, end: node.endIndex, raw: node.text })
  }
  targets.sort((a, b) => a.start - b.start)

  const parts: string[] = []
  let   cursor = 0
  let   count  = 0
  const total  = targets.length
  for (const t of targets) {
    if (t.start < cursor) continue   // - overlap guard (shouldn't happen) - \\
    parts.push(source.slice(cursor, t.start))
    const bytes = _decode_literal(t.raw)
    if (bytes && bytes.length > 0) {
      const { salt, ct } = _weave_bytes(bytes, weave_key_hex)
      if (Buffer.compare(simulate_uw(salt, ct, weave_key_hex), bytes) === 0) {
        parts.push(`(__uw("${salt}","${ct}"))`)
        count++
        cursor = t.end
        continue
      }
    }
    parts.push(t.raw)   // - couldn't decode safely → leave verbatim - \\
    cursor = t.end
  }
  if (cursor < source.length) parts.push(source.slice(cursor))
  const woven = parts.join('')

  // - belt-and-suspenders: the woven output MUST still parse cleanly. if not (or parse throws), revert. - \\
  let recheck: ReturnType<typeof parser.parse>
  try {
    recheck = parser.parse(woven)
  } catch {
    return { woven: source, did_weave: false, count: 0, total, reason: 'woven_reparse_throw' }
  }
  if (!recheck || recheck.rootNode.hasError) {
    return { woven: source, did_weave: false, count: 0, total, reason: 'woven_reparse_failed' }
  }

  return { woven, did_weave: true, count, total }

}
