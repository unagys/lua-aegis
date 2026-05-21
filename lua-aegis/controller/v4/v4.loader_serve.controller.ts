// - v4 loader serve — serves the _bsdata0 bootstrap at /scripts/v4/loaders/:script_id.lua - \\
// - on cache miss the bootstrap fetches the full loader from /api/v8/init/:uuid.lua - \\

import { NextRequest, NextResponse }      from 'next/server'
import * as rate_limit                     from '@core/security/rateLimit'
import * as middleware                     from '@core/security/requestGuard'
import * as projects_dal                   from '@core/database/dal/projects'
import { build_bootstrap }                from '@core/loader/build_bootstrap'
import { __rl_api_public,
         __loader_allowed_ua_patterns }   from '@/lib/constants'
import { env }                            from '@/lib/env'

// - standard UUID format: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx - \\
const __uuid_re = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i


/**
 * @description GET /scripts/v4/loaders/:script_id.lua
 *   serves the full patched loader lua source for a script.
 *   script_id = UUID of the script (stable, shareable URL).
 *   no auth required — the URL itself is the access token.
 *   optional query: key=<32-char> — embeds key in entry-point (personalized loader)
 *
 * @param {NextRequest}                   req
 * @param {{ script_id: string }} params  - script_id.lua segment from Next.js
 * @returns {NextResponse} 200 lua source | 400 | 404 | 429 | 500
 */
export async function handle_loader_serve(
  req   : NextRequest,
  params: { script_id: string },
): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`loader_serve:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return new NextResponse('-- rate_limit\n', { status: 429, headers: hdrs })
  }

  // - user-agent gate — only roblox client + whitelisted executors allowed.                          - \\
  // -   browsers (Accept: text/html) never reach this handler — middleware rewrites them to          - \\
  // -   /forbidden so the same URL bar renders the styled page from /app/forbidden.                  - \\
  // -   executors / curl / non-browser callers fall through here and get the plain 403 lua-comment.  - \\
  const ua    = req.headers.get('user-agent') ?? ''
  const ua_ok = __loader_allowed_ua_patterns.some(re => re.test(ua))
  if (!ua_ok) {
    return new NextResponse('-- forbidden_ua\n', { status: 403, headers: hdrs })
  }

  // - strip .lua extension if present - \\
  const script_id = params.script_id.replace(/\.lua$/, '')

  if (!__uuid_re.test(script_id)) {
    return new NextResponse('-- invalid_id\n', { status: 400, headers: hdrs })
  }

  // - fetch script row - \\
  let script_row: Awaited<ReturnType<typeof projects_dal.script_by_id>>
  try {
    script_row = await projects_dal.script_by_id(script_id)
  } catch {
    return new NextResponse('-- internal\n', { status: 500, headers: hdrs })
  }

  if (!script_row) {
    return new NextResponse('-- not_found\n', { status: 404, headers: hdrs })
  }

  // - build _bsdata0 bootstrap - \\
  let bootstrap_src: string
  try {
    bootstrap_src = build_bootstrap({
      script_uuid       : script_row.id,
      project_id        : script_row.project_id,
      app_url           : env.app_url,
      version           : script_row.version,
      heartbeat_interval: script_row.heartbeat ? 20 : 0,
      script_name       : script_row.name,
      flags_src         : {
        ffa_mode       : script_row.ffa_mode,
        dev_consoles   : script_row.dev_consoles,
        heartbeat      : script_row.heartbeat,
        fast_mode      : script_row.fast_mode,
        auto_sec_update: script_row.auto_sec_update,
      },
    })
  } catch (e) {
    console.log('[ - V4 LOADER SERVE - ] build_bootstrap failed:', (e as Error).message)
    return new NextResponse('-- build_failed\n', { status: 500, headers: hdrs })
  }

  return new NextResponse(bootstrap_src, {
    status : 200,
    headers: {
      ...hdrs,
      'Content-Type' : 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })

}
