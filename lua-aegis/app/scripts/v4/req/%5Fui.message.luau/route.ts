// - serves the in-game message dialog UI module — fetched lazily by the loader the first  - \\
// - time a message arrives, then cached in the loader's memory for the rest of the session.  - \\
// -                                                                                              - \\
// - server-side Redis cache (via load_loader_src) + per-IP __rl_loader (120/min unified across   - \\
// - every loader-facing endpoint). cache key embeds the file mtime so a rebuild auto-invalidates - \\
// - without CF purge. middleware sends no-store so CF passes through.                            - \\

import { NextRequest, NextResponse } from 'next/server'
import { join }                      from 'node:path'
import { load_loader_src }           from '@core/cache/loader_src_cache'
import * as middleware               from '@core/security/requestGuard'
import * as rate_limit               from '@core/security/rateLimit'
import { __rl_loader }               from '@/lib/constants'

const __module_path = join(process.cwd(), 'core', 'loader', 'cdn', '_msg.lg.luau')

/**
 * @description GET /scripts/v4/req/_ui.message.luau
 *   serves the message dialog Luau module. response is `return _msg` so the loader can:
 *     local __mod = loadstring(body)()
 *     __mod.render(title, desc)
 * @param {NextRequest} req
 * @returns {NextResponse} 200 lua source | 429 | 500 on disk read failure
 */
export async function GET(req: NextRequest): Promise<NextResponse> {

  const __ip    = middleware.get_client_ip(req)
  const __rl    = rate_limit.check_rate_limit(`ui_message:${__ip}`, __rl_loader.window_ms, __rl_loader.max)
  const __hdrs  = rate_limit.rate_limit_headers(__rl_loader.max, __rl.remaining, __rl.reset_ms)
  if (!__rl.allowed) {
    return new NextResponse('-- rate_limit\n', { status: 429, headers: { ...__hdrs, 'Content-Type': 'text/plain; charset=utf-8' } })
  }

  let __src: string
  try {
    __src = await load_loader_src({
      file_path: __module_path,
      prefix   : 'msg_module',
    })
  } catch (e) {
    console.log(`[ - UI_MESSAGE - ] FATAL: cannot read ${__module_path}: ${(e as Error).message}`)
    return new NextResponse('-- internal\n', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  }

  return new NextResponse(__src, {
    status : 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })

}
