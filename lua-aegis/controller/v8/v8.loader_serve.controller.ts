// - v8 loader serve — serves the full patched loader at a hash-based public URL - \\
// - hash = script_uuid without dashes (32 hex chars), no auth required - \\

import { NextRequest, NextResponse } from 'next/server'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware               from '@core/security/requestGuard'
import * as projects_dal             from '@core/database/dal/projects'
import { build_loader }             from '@core/loader/patch_loader'
import { __rl_api_public }          from '@/lib/constants'
import { env }                      from '@/lib/env'

// - pattern: 32 lowercase hex chars (uuid without dashes) - \\
const __hash_re = /^[0-9a-f]{32}$/

/**
 * @description convert a 32-char hex hash back to a UUID string
 * @param {string} hash - 32 hex chars e.g. "1a1388f3966bb5f5adcc358537190cad"
 * @returns {string} uuid e.g. "1a1388f3-966b-b5f5-adcc-358537190cad"
 */
function _hash_to_uuid(hash: string): string {

  return [
    hash.slice(0,  8),
    hash.slice(8,  12),
    hash.slice(12, 16),
    hash.slice(16, 20),
    hash.slice(20, 32),
  ].join('-')

}

/**
 * @description GET /api/v8/loaders/:hash.lua
 *   serves the full patched loader lua source for a script.
 *   hash = script UUID without dashes (stable, shareable URL).
 *   no auth required — the URL itself is the access token.
 *   optional query: key=<32-char> — embeds key in entry-point (personalized loader)
 *
 * @param {NextRequest}             req
 * @param {{ hash: string }} params - hash.lua (Next.js passes full segment including .lua)
 * @returns {NextResponse} 200 lua source | 400 | 404 | 429 | 500
 */
export async function handle_loader_serve(
  req   : NextRequest,
  params: { hash: string },
): Promise<NextResponse> {

  // - v8 kill-switch: stop serving legacy loader source during phase-out. - \\
  if (process.env.LUA_AEGIS_V8_DISABLED === '1') {
    return new NextResponse('OUTDATED_LOADER', { status: 410, headers: { 'Content-Type': 'text/plain' } })
  }

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`loader_serve:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return new NextResponse('-- rate_limit\n', { status: 429, headers: hdrs })
  }

  // - strip .lua extension if present (Next.js includes it in the segment) - \\
  const raw_hash = params.hash.replace(/\.lua$/, '')

  if (!__hash_re.test(raw_hash)) {
    return new NextResponse('-- invalid_hash\n', { status: 400, headers: hdrs })
  }

  const script_uuid = _hash_to_uuid(raw_hash)

  // - fetch script row - \\
  let script_row: Awaited<ReturnType<typeof projects_dal.script_by_id>>
  try {
    script_row = await projects_dal.script_by_id(script_uuid)
  } catch {
    return new NextResponse('-- internal\n', { status: 500, headers: hdrs })
  }

  if (!script_row || script_row.status !== 'active') {
    return new NextResponse('-- not_found\n', { status: 404, headers: hdrs })
  }

  // - optional per-user key embed - \\
  const user_key = req.nextUrl.searchParams.get('key') ?? undefined

  // - build patched loader - \\
  let loader_src: string
  try {
    loader_src = build_loader({
      script_uuid       : script_row.id,
      version           : script_row.version,
      base_url          : env.app_url,
      heartbeat_interval: script_row.heartbeat ? 30 : 0,
      user_key,
    })
  } catch (e) {
    console.log('[ - LOADER SERVE - ] build_loader failed:', (e as Error).message)
    return new NextResponse('-- build_failed\n', { status: 500, headers: hdrs })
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
