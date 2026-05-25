// - GET /api/executor-compability.lua — returns a small Lua snippet that prints the request's    - \\
// - User-Agent and whether it's on the supported executor allowlist. usage from inside an executor: - \\
// -                                                                                                   - \\
// -   loadstring(game:HttpGet("https://luaegis.net/api/executor-compability.lua"))()                  - \\
// -                                                                                                   - \\
// - the UA the executor sends gets reflected back, so users can verify what their client identifies   - \\
// - itself as before opening a support ticket. the allowlist is sourced from                          - \\
// - models/executor-useragent/allowed.json via lib/constants.ts — no duplication.                      - \\

import { NextRequest, NextResponse }    from 'next/server'
import { __loader_allowed_ua_meta,
         __loader_allowed_ua_patterns } from '@/lib/constants'

// - cap so a 10MB UA doesn't get echoed back as 10MB of lua text - \\
const __max_ua_len = 512

/**
 * @description escape an arbitrary byte string for safe inclusion inside a Lua double-quoted string
 *   literal. handles the standard escapes (backslash, quote, CR/LF/TAB) and hex-encodes any other
 *   control bytes so the resulting literal always parses and never breaks out of the string.
 * @param   {string} s - raw input
 * @returns {string}     contents safe to embed between two `"` characters
 */
function escape_lua_string(s: string): string {

  return s
    .replace(/\\/g, '\\\\')
    .replace(/"/g,  '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F\x7F]/g, c => '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0'))
}

/**
 * @description build the Lua response body. always prints the UA; appends a SUPPORTED line with the
 *   matched executor name when allowed, or a NOT SUPPORTED line + the list of supported executors
 *   when not.
 * @param   {string} ua - raw user-agent header (already length-capped)
 * @returns {string}      lua source ready to be `loadstring`'d
 */
function build_lua(ua: string): string {

  const __safe_ua  = `"${escape_lua_string(ua)}"`
  const __matched  = __loader_allowed_ua_meta.find((_p, i) => __loader_allowed_ua_patterns[i].test(ua))
  const __header   = `print("[Lua Aegis] Compatibility check")`
  const __ua_line  = `print("[Lua Aegis] Your User-Agent: " .. ${__safe_ua})`

  if (__matched) {
    return [
      __header,
      __ua_line,
      `print("[Lua Aegis] Detected executor: ${escape_lua_string(__matched.name)}")`,
      `print("[Lua Aegis] Status: SUPPORTED")`,
    ].join('\n') + '\n'
  }

  const __supported = __loader_allowed_ua_meta.map(p => p.name).join(', ')
  return [
    __header,
    __ua_line,
    `print("[Lua Aegis] Status: NOT SUPPORTED")`,
    `print("[Lua Aegis] Supported executors: ${escape_lua_string(__supported)}")`,
  ].join('\n') + '\n'
}

/**
 * @description GET handler — returns plain text Lua. no caching so the printed UA always reflects
 *   the current request (don't want intermediaries serving a stale UA from a different client).
 * @param   {NextRequest} req
 * @returns {NextResponse}
 */
export async function GET(req: NextRequest): Promise<NextResponse> {

  const __raw_ua = (req.headers.get('user-agent') ?? '').slice(0, __max_ua_len)

  return new NextResponse(build_lua(__raw_ua), {
    status : 200,
    headers: {
      'Content-Type'              : 'text/plain; charset=utf-8',
      'Cache-Control'             : 'no-store, max-age=0',
      'X-Content-Type-Options'    : 'nosniff',
    },
  })

}
