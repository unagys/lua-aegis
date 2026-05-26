// - serves the in-game message dialog UI module — fetched lazily by the loader the first  - \\
// - time a message arrives, then cached in the loader's memory for the rest of the session.  - \\
// -                                                                                              - \\
// - server-side Redis cache (via load_loader_src). cache key embeds the file mtime so a rebuild   - \\
// - auto-invalidates without CF purge. middleware sends no-store so CF passes through.            - \\

import { NextRequest, NextResponse } from 'next/server'
import { join }                      from 'node:path'
import { load_loader_src }           from '@core/cache/loader_src_cache'

const __module_path = join(process.cwd(), 'core', 'loader', 'cdn', '_msg.lg.luau')

/**
 * @description GET /scripts/v4/req/_ui.message.luau
 *   serves the message dialog Luau module. response is `return _msg` so the loader can:
 *     local __mod = loadstring(body)()
 *     __mod.render(title, desc)
 * @param {NextRequest} _req
 * @returns {NextResponse} 200 lua source | 500 on disk read failure
 */
export async function GET(_req: NextRequest): Promise<NextResponse> {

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
