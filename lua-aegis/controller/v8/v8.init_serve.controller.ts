// - v8 init serve — serves the full patched loader at /api/v8/init/:uuid.lua - \\
// - always returns 200 OK; invalid/unauthorized = "return;" so executor kicks gracefully - \\

import { NextRequest, NextResponse } from 'next/server'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware               from '@core/security/requestGuard'
import * as projects_dal             from '@core/database/dal/projects'
import * as users_dal                from '@core/database/dal/users'
import * as unused_keys              from '@core/database/dal/unused_keys'
import { build_loader }             from '@core/loader/patch_loader'
import { __rl_auth_init,
         __auth_key_len }           from '@/lib/constants'
import { env }                      from '@/lib/env'

// - standard UUID pattern - \\
const __uuid_re = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * @description GET /api/v8/init/:uuid.lua?k=KEY
 *   serves the full patched loader source for a script.
 *   - if ffa_mode = true  → no key required, serve without whitelist check
 *   - if ffa_mode = false → ?k= must be a valid active non-expired license key
 *   always returns 200 OK — error cases return "return;" lua so executor stops gracefully
 *   (some executors return "" for non-200 responses, which would silently break the loader)
 *
 * @param {NextRequest}             req
 * @param {{ uuid: string }} params - uuid.lua segment from Next.js
 * @returns {NextResponse} 200 lua source (loader or "return;" on error)
 */
export async function handle_init_serve(
  req   : NextRequest,
  params: { uuid: string },
): Promise<NextResponse> {

  // - v8 kill-switch: stop serving legacy init loader source during phase-out. - \\
  if (process.env.LUA_AEGIS_V8_DISABLED === '1') {
    return new NextResponse('OUTDATED_LOADER', { status: 410, headers: { 'Content-Type': 'text/plain' } })
  }

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`init_serve:${ip}`, __rl_auth_init.window_ms, __rl_auth_init.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_auth_init.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    console.log('[ - V8 INIT SERVE - ] rate limited:', ip)
    return new NextResponse('return;\n', { status: 200, headers: hdrs })
  }

  // - strip .lua extension if present - \\
  const script_uuid = params.uuid.replace(/\.lua$/, '')

  if (!__uuid_re.test(script_uuid)) {
    console.log('[ - V8 INIT SERVE - ] invalid uuid:', params.uuid)
    return new NextResponse('return;\n', { status: 200, headers: hdrs })
  }

  // - fetch script row - \\
  let script_row: Awaited<ReturnType<typeof projects_dal.script_by_id>>
  try {
    script_row = await projects_dal.script_by_id(script_uuid)
  } catch (e) {
    console.log('[ - V8 INIT SERVE - ] db error fetching script:', (e as Error).message)
    return new NextResponse('return;\n', { status: 200, headers: hdrs })
  }

  if (!script_row) {
    console.log('[ - V8 INIT SERVE - ] script not found:', script_uuid)
    return new NextResponse('return;\n', { status: 200, headers: hdrs })
  }

  console.log('[ - V8 INIT SERVE - ] script:', script_uuid, '| ffa_mode:', script_row.ffa_mode)

  const k = req.nextUrl.searchParams.get('k') ?? undefined

  // - whitelist check if not ffa_mode - \\
  if (!script_row.ffa_mode) {
    if (!k || k.length !== __auth_key_len) {
      console.log('[ - V8 INIT SERVE - ] key missing or wrong length for whitelisted script:', script_uuid)
      return new NextResponse('return;\n', { status: 200, headers: hdrs })
    }

    // - pre-claim check: try claimed users first (active key), then unused_keys (not yet claimed) - \\
    // - HWID match deferred to /auth/init; here we only confirm key exists + isn't banned/expired - \\
    const __now_s = Math.floor(Date.now() / 1000)

    const __user = await users_dal.user_by_key(script_row.project_id, k).catch(() => null)
    if (__user) {
      if (__user.status === 'banned') {
        console.log('[ - V8 INIT SERVE - ] user banned')
        return new NextResponse('return;\n', { status: 200, headers: hdrs })
      }
      if (__user.key_expire != null && __user.key_expire < __now_s) {
        console.log('[ - V8 INIT SERVE - ] key expired')
        return new NextResponse('return;\n', { status: 200, headers: hdrs })
      }
    } else {
      const __unclaimed = await unused_keys.unused_get(k, script_row.project_id).catch(() => null)
      if (!__unclaimed) {
        console.log('[ - V8 INIT SERVE - ] key not found for script:', script_uuid)
        return new NextResponse('return;\n', { status: 200, headers: hdrs })
      }
      if (__unclaimed.key_expire != null && __unclaimed.key_expire < __now_s) {
        console.log('[ - V8 INIT SERVE - ] unclaimed key expired')
        return new NextResponse('return;\n', { status: 200, headers: hdrs })
      }
    }
  }

  // - build full patched loader - \\
  let loader_src: string
  try {
    loader_src = build_loader({
      script_uuid       : script_row.id,
      version           : script_row.version,
      base_url          : env.app_url,
      heartbeat_interval: script_row.heartbeat ? 30 : 0,
      use_vararg        : true,
    })
  } catch (e) {
    console.log('[ - V8 INIT SERVE - ] build_loader failed:', (e as Error).message)
    return new NextResponse('return;\n', { status: 500, headers: hdrs })
  }

  return new NextResponse(loader_src, {
    status : 200,
    headers: {
      ...hdrs,
      'Content-Type' : 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })

}
