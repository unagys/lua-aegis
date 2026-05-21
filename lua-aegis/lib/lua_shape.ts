
// - silhouette (Aegis = shield), padding the margins with `--[[ ]]` block-comment fillers. the output - \\
// - stays valid + semantically identical because we only ever insert SEPARATORS (whitespace / block  - \\
// - comments) between the original tokens, in order — never splitting a token or a string.            - \\
// - the serve route validates the result with luaparse and falls back to plain source on any doubt.   - \\

// !!! TOKENIZER — strips comments, keeps strings + every other token verbatim as an atom !!! \\

const __is_name_start = (c: string) => /[A-Za-z_]/.test(c)
const __is_name_part  = (c: string) => /[A-Za-z0-9_]/.test(c)
const __is_digit      = (c: string) => c >= '0' && c <= '9'

// - measure a long-bracket opener at `i` (`[[`, `[==[`, …). returns the `=` count, or -1 if not one. - \\
function __long_bracket_level(src: string, i: number): number {
  if (src[i] !== '[') return -1
  let j = i + 1
  let eq = 0
  while (src[j] === '=') { eq++; j++ }
  return src[j] === '[' ? eq : -1
}

// - skip a long bracket (string or comment body) starting at the opener `i` with `eq` equals signs. - \\
function __skip_long_bracket(src: string, i: number, eq: number): number {
  const close = ']' + '='.repeat(eq) + ']'
  const end   = src.indexOf(close, i + eq + 2)
  return end < 0 ? src.length : end + close.length
}

function __skip_short_string(src: string, i: number): number {
  const quote = src[i]
  let j = i + 1
  while (j < src.length) {
    const c = src[j]
    if (c === '\\') { j += 2; continue }
    if (c === quote) return j + 1
    if (c === '\n')  return j           // - unterminated; bail (validation will catch) - \\
    j++
  }
  return src.length
}

/**
 * @description tokenize Lua into a flat list of code atoms (comments removed). strings + long
 *   strings are kept whole; multi-char operators are single atoms.
 * @param {string} src
 * @returns {string[]}
 */
export function tokenize_lua(src: string): string[] {

  const toks: string[] = []
  const n = src.length
  let   i = 0

  while (i < n) {
    const c = src[i]

    if (/\s/.test(c)) { i++; continue }

    // - comments: `--[[ ]]` (long) or `-- …` (line). dropped entirely. - \\
    if (c === '-' && src[i + 1] === '-') {
      i += 2
      const eq = __long_bracket_level(src, i)
      if (eq >= 0) { i = __skip_long_bracket(src, i, eq); continue }
      while (i < n && src[i] !== '\n') i++
      continue
    }

    // - long string `[[ ]]` / `[==[ ]==]` - \\
    const lvl = __long_bracket_level(src, i)
    if (lvl >= 0) { const s = i; i = __skip_long_bracket(src, i, lvl); toks.push(src.slice(s, i)); continue }

    // - short string - \\
    if (c === '"' || c === "'") { const s = i; i = __skip_short_string(src, i); toks.push(src.slice(s, i)); continue }

    // - name / keyword - \\
    if (__is_name_start(c)) { const s = i; while (i < n && __is_name_part(src[i])) i++; toks.push(src.slice(s, i)); continue }

    // - number (incl. hex / float). stop before `..` so concat isn't swallowed. - \\
    if (__is_digit(c) || (c === '.' && __is_digit(src[i + 1]))) {
      const s = i
      i++
      while (i < n) {
        const d = src[i]
        if (d === '.' && src[i + 1] === '.') break
        if (/[0-9a-fA-FxXpP.]/.test(d) || ((d === '+' || d === '-') && /[eEpP]/.test(src[i - 1]))) { i++; continue }
        break
      }
      toks.push(src.slice(s, i)); continue
    }

    // - multi-char operators - \\
    if (src.startsWith('...', i)) { toks.push('...'); i += 3; continue }
    const two = src.substr(i, 2)
    if (two === '..' || two === '==' || two === '~=' || two === '<=' || two === '>=' || two === '::' || two === '//') {
      toks.push(two); i += 2; continue
    }

    toks.push(c); i++
  }

  return toks

}

// !!! SHAPER !!! \\

// - is `a` a token that completes a prefix-expression (so `a (` / `a "x"` reads as a CALL)? only - \\
// - after one of these does a leading `(`/`[`/`{`/string become Lua's ambiguous-call across lines. - \\
const __kw_non_value = new Set([
  'and','or','not','return','then','do','else','elseif','in','while','if','local','function','repeat','until','for','goto',
])
function __is_value_ender(a: string): boolean {
  if (a === ')' || a === ']' || a === '}')                          return true
  if (a === 'end' || a === 'true' || a === 'false' || a === 'nil')  return true
  if (a[0] === '"' || a[0] === "'" || a.startsWith('[[') || a.startsWith('[=')) return true
  if (a[0] >= '0' && a[0] <= '9')                                   return true
  if (/^[A-Za-z_]/.test(a))                                         return !__kw_non_value.has(a)
  return false
}

// - whether breaking a line right BEFORE `t` would create the ambiguous-call. only true when `t` - \\
// - could start a call AND `prev` ended a prefix-expression; e.g. `.. "x"` or `= (` are safe.     - \\
function __no_break_before(t: string, prev?: string | null): boolean {
  const trig = t === '(' || t === '[' || t === '{' || t[0] === '"' || t[0] === "'" || t.startsWith('[[') || t.startsWith('[=')
  if (!trig)                              return false
  if (prev === undefined || prev === null) return true   // - unknown context → stay conservative - \\
  return __is_value_ender(prev)
}

// - is the char at `pos` escaped by an odd run of backslashes just before it? (don't split there). - \\
function __escaped_at(s: string, pos: number): boolean {
  let n = 0, j = pos - 1
  while (j >= 0 && s[j] === '\\') { n++; j-- }
  return n % 2 === 1
}

/**
 * @description split long string literals into `"a" .. "b" .. …` pieces so the image filler can flow
 *   them into small pixel runs (clean, high-res art) instead of overflowing a whole string. content
 *   is preserved (concatenation === original); never cuts inside an escape. inserts `..` operator atoms.
 * @param {string[]} atoms
 * @param {number}   chunk - target piece size
 * @returns {string[]}
 */
export function split_strings(atoms: string[], chunk = 4): string[] {
  const out: string[] = []
  for (const a of atoms) {
    const q = a[0]
    if ((q === '"' || q === "'") && a.length > chunk + 2) {
      const inner = a.slice(1, -1)
      const parts: string[] = []
      let i = 0
      while (i < inner.length) {
        let end = Math.min(i + chunk, inner.length)
        while (end < inner.length && __escaped_at(inner, end)) end++
        parts.push(inner.slice(i, end))
        i = end
      }
      if (parts.length <= 1) { out.push(a); continue }
      for (let p = 0; p < parts.length; p++) {
        out.push(q + parts[p] + q)
        if (p < parts.length - 1) out.push('..')
      }
    } else {
      out.push(a)
    }
  }
  return out
}

// - block-comment filler of EXACTLY `p` columns (spaces when too small for a `--[[]]`). content is - \\
// - dashes only, so it can never contain `]]` and close early.                                     - \\
function __filler(p: number): string {
  if (p <= 0) return ''
  if (p < 6)  return ' '.repeat(p)
  return '--[[' + '-'.repeat(p - 6) + ']]'
}


// - Aegis logo silhouette as a per-row [indent, width] profile, rasterized from the brand SVG       - \\
// - (components/icons/aegis_logo.tsx, viewBox 86×101) at a monospace-corrected resolution. each row  - \\
// - reserves `width` columns of "ink" starting at column `indent`; the shaper fills ink with real    - \\
// - code (top rows) then block-comment fillers (lower rows), so the whole mark always renders.        - \\
const __aegis_rows: ReadonlyArray<readonly [number, number]> = [
  [0,0],[39,4],[37,6],[35,8],[32,11],[30,13],[27,16],[25,18],[23,20],[20,23],[18,25],[15,27],
  [13,29],[11,30],[9,31],[7,32],[5,33],[4,32],[3,31],[3,28],[2,40],[2,40],[2,40],[2,40],[2,40],
  [2,40],[2,40],[2,40],[2,40],[2,40],[2,40],[2,40],[2,39],[2,39],[11,29],[8,31],[6,32],[4,33],
  [3,32],[3,30],[3,28],[3,85],[3,84],[3,82],[4,79],[4,77],[5,74],[7,70],[8,67],[10,63],[22,49],
  [20,50],[18,49],
]

/**
 * @description reflow tokenized Lua into an arbitrary 2D image mask (e.g. a rasterized photo). each
 *   row carries its ink RUNS ([col, width]); runs are filled left-to-right with whole code tokens
 *   then `--[[ ]]` block fillers, light pixels stay spaces — so the picture emerges from code density
 *   yet stays REAL, valid Lua (verified with luaparse before serving). the only correctness rule is
 *   that no line may START with `(`/`[`/string (Lua's ambiguous-call), so we never break before those
 *   at a row's tail — pulling them onto the current line instead.
 * @param {string[]} atoms
 * @param {ReadonlyArray<ReadonlyArray<readonly [number, number]>>} rows - per-row ink runs [col,width]
 * @returns {string}
 */
export function shape_image(
  atoms: string[],
  rows : ReadonlyArray<ReadonlyArray<readonly [number, number]>>,
): string {

  const lines: string[] = []
  let   k = 0

  for (const runs of rows) {
    if (runs.length === 0) { lines.push(''); continue }

    let line = ''
    for (let ri = 0; ri < runs.length; ri++) {
      const [col, w] = runs[ri]
      const last_run = ri === runs.length - 1
      // - reach this run's column; if a previous oversized token overflowed past it, still force a - \\
      // - single separating space so adjacent tokens never merge (e.g. `return`+`table`).           - \\
      if (line.length < col) line += ' '.repeat(col - line.length)
      else if (line.length > 0 && line[line.length - 1] !== ' ') line += ' '
      let code = ''
      while (k < atoms.length) {
        const t    = atoms[k]
        const prev = k > 0 ? atoms[k - 1] : null
        const next = code ? code + ' ' + t : t
        // - never split a token; on the row's LAST run never break before a token that would start a - \\
        // - call after a value (Lua's ambiguous-call across newlines). prev decides (`.. "x"` is fine). - \\
        if (code && next.length > w && !(last_run && __no_break_before(t, prev))) break
        code = next
        k++
      }
      // - tokens are never clipped; an oversized token simply overflows into adjacent pixels. a    - \\
      // - trailing `-` fused with a `--[[` filler would read as a line comment, so keep them apart. - \\
      if (code.length >= w) {
        line += code
      } else {
        const __gap = w - code.length
        const __sep = code.endsWith('-') && __gap >= 6 ? ' ' : ''
        line += code + __sep + __filler(__gap - __sep.length)
      }
    }

    lines.push(line.replace(/\s+$/, ''))
  }

  // - tail: any code beyond the image's ink capacity spills into plain rows below. - \\
  while (k < atoms.length) {
    let row = atoms[k++]
    while (k < atoms.length) {
      const t = atoms[k]
      if ((row + ' ' + t).length > 90 && !__no_break_before(t, atoms[k - 1] ?? null)) break
      row += ' ' + t; k++
    }
    lines.push(row)
  }

  return lines.join('\n')

}

/**
 * @description reflow tokenized Lua into the Aegis logo silhouette. ink columns (per the rasterized
 *   profile) are filled left-to-right with code, then block-comment fillers once the code runs out,
 *   so the full mark always shows. tokens are emitted in order separated only by whitespace/comments
 *   — so the program is byte-for-byte equivalent (verified with luaparse before serving).
 * @param {string[]} atoms
 * @returns {string}
 */
export function shape_as_aegis(atoms: string[]): string {

  const __max_w = Math.max(...__aegis_rows.map(([, w]) => w))
  const lines: string[] = []
  let   k = 0                                                       // - atom cursor - \\

  // - greedily pack whole atoms up to `target` cols, never breaking before a `(` / string (Lua's - \\
  // - ambiguous-call rule). returns '' once atoms are exhausted.                                   - \\
  const pack = (target: number): string => {
    let row = ''
    while (k < atoms.length) {
      const t    = atoms[k]
      const next = (row ? row + ' ' : '') + t
      if (row && next.length > target && !__no_break_before(t)) break
      row = next
      k++
    }
    return row
  }

  for (const [indent, width] of __aegis_rows) {
    if (width <= 0) { lines.push(''); continue }
    const code = pack(width)
    const pad  = width - code.length
    const sep  = code.endsWith('-') && pad >= 6 ? ' ' : ''
    lines.push(' '.repeat(indent) + code + sep + (pad - sep.length > 0 ? __filler(pad - sep.length) : ''))
  }

  // - tail safety: if the code outgrows the logo's capacity, spill the remainder below the mark. - \\
  while (k < atoms.length) lines.push('  ' + pack(__max_w))

  return lines.join('\n')

}
