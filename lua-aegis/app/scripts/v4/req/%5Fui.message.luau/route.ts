// - serves the in-game message dialog UI module — fetched lazily by the loader the first  - \\
// - time a message arrives, then cached in the loader's memory for the rest of the session.  - \\
// -                                                                                              - \\
// - server-side Redis cache (via load_loader_src). cache identity embeds the file mtime so a rebuild - \\
// - auto-invalidates without CF purge. middleware sends no-store so CF passes through.            - \\

import { NextRequest, NextResponse } from 'next/server'
import { createHmac }                from 'node:crypto'
import { join }                      from 'node:path'
import { load_loader_src }           from '@core/cache/loader_src_cache'
import { req_secret }                from '@/lib/env'

const __module_path = join(process.cwd(), 'core', 'loader', 'cdn', '_msg.lg.luau')

/**
 * @description GET /scripts/v4/req/_ui.message.luau
 *   serves the message dialog Luau module. response is `return _msg` so the loader can:
 *     local __mod = loadstring(body)()
 *     __mod.render(title, desc)
 * @param {NextRequest} _req
 * @returns {NextResponse} 200 lua source | 500 on disk read failure
 */
// - CF edge cache strategy: same as luaegisinit.luau — short s-maxage + source-identity ETag. - \\
const __EDGE_MAX_AGE_S     = 60
const __EDGE_CDN_MAX_AGE_S = 300

export async function GET(req: NextRequest): Promise<NextResponse> {

  const __t_total = performance.now()

  let __src     : string
  let __timing  : string
  let __identity: string

  try {
    const __r = await load_loader_src({
      file_path: __module_path,
      prefix   : 'msg_module',
    })
    __src      = __r.value
    __identity = __r.identity
    const __t  = __r.timings
    __timing   = `stat;dur=${__t.stat_ms.toFixed(2)}, cache;desc="hit=${__t.cache_hit}";dur=${__t.redis_ms.toFixed(2)}, disk;dur=${__t.disk_ms.toFixed(2)}`
  } catch (e) {
    console.log(`[ - UI_MESSAGE - ] FATAL: cannot read ${__module_path}: ${(e as Error).message}`)
    return new NextResponse('-- internal\n', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  }

  const __etag = `"${__identity}"`

  // - revalidation short-circuit: CF sends If-None-Match on expired cache; matching identity → 304. - \\
  const __if_none_match = req.headers.get('if-none-match')
  if (__if_none_match === __etag) {
    const __total_ms = performance.now() - __t_total
    return new NextResponse(null, {
      status : 304,
      headers: {
        'Cache-Control'    : `public, max-age=${__EDGE_MAX_AGE_S}, s-maxage=${__EDGE_CDN_MAX_AGE_S}, must-revalidate`,
        'CDN-Cache-Control': `public, s-maxage=${__EDGE_CDN_MAX_AGE_S}`,
        'ETag'             : __etag,
        'Server-Timing'    : `${__timing}, total;dur=${__total_ms.toFixed(2)}, 304_match;dur=0`,
      },
    })
  }

  // - self-heal signing (2026-07-02): x-lg-sig = HMAC(bsdata_master, body) so the loader verifies this - \\
  // - loadstring'd UI module wasn't tampered. loader treats it as optional (absent → allowed).         - \\
  const __bs_master = createHmac('sha256', req_secret('BOOTSTRAP_SECRET', 'lua-aegis-dev-bootstrap')).update('bsdata-master-v1').digest('hex')
  const __body_sig  = createHmac('sha256', Buffer.from(__bs_master, 'hex')).update(__src).digest('hex')

  const __total_ms = performance.now() - __t_total
  return new NextResponse(__src, {
    status : 200,
    headers: {
      'Content-Type'     : 'text/plain; charset=utf-8',
      'x-lg-sig'         : __body_sig,
      'Cache-Control'    : `public, max-age=${__EDGE_MAX_AGE_S}, s-maxage=${__EDGE_CDN_MAX_AGE_S}, must-revalidate`,
      'CDN-Cache-Control': `public, s-maxage=${__EDGE_CDN_MAX_AGE_S}`,
      'ETag'             : __etag,
      'Server-Timing'    : `${__timing}, total;dur=${__total_ms.toFixed(2)}`,
    },
  })

}
