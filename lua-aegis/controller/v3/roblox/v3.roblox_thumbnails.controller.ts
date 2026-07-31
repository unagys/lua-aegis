import { NextRequest, NextResponse } from 'next/server'
import * as rate_limit               from '@core/security/rateLimit'
import * as middleware                from '@core/security/requestGuard'
import * as models                    from '@/models'
import { __rl_api_public }            from '@/lib/constants'

// - roblox game icon thumbnail proxy — avoids CORS from client - \\
const __roblox_thumbs_url = 'https://thumbnails.roblox.com/v1/places/gameicons'

/**
 * @description server-side batch fetch of Roblox game icon URLs by place id. best-effort: returns a
 *   placeId->imageUrl map, dropping any that fail or are non-numeric. deduped and capped at 50 (the
 *   upstream batch limit). shares the 1h fetch cache with the public proxy above.
 * @param {string[]} place_ids - place ids (numeric strings; non-numeric are ignored).
 * @returns {Promise<Map<string, string>>}
 */
export async function fetch_game_icons(place_ids: string[]): Promise<Map<string, string>> {

  const __out = new Map<string, string>()
  const __ids = [...new Set(place_ids.filter(p => /^\d+$/.test(p)))].slice(0, 50)
  if (__ids.length === 0) return __out

  try {
    const url  = `${__roblox_thumbs_url}?placeIds=${__ids.join(',')}&returnPolicy=PlaceHolder&size=150x150&format=Png&isCircular=false`
    // - 5s ceiling, same as the Roblox user proxy: without it a hanging upstream stalls every - \\
    // - cache-miss analytics request, since this runs inline on that path.                     - \\
    const res  = await fetch(url, { next: { revalidate: 3600 }, signal: AbortSignal.timeout(5000) })
    const json = await res.json() as { data: { targetId: number; state: string; imageUrl: string }[] }
    for (const __entry of json.data ?? []) {
      if (__entry.state === 'Completed' && __entry.imageUrl) __out.set(String(__entry.targetId), __entry.imageUrl)
    }
  } catch {
    // - best-effort: a Roblox outage just means no icons this window. - \\
  }
  return __out

}

/**
 * @description GET /api/v3/roblox/thumbnails?pids=123,456 — batch-fetch game icon URLs
 *   from the Roblox thumbnails API and return a pid→imageUrl map wrapped in the v3 envelope.
 *   per-IP rate-limited via __rl_api_public so a botnet can't exhaust the upstream Roblox
 *   API quota through this unauth'd proxy.
 * @param {NextRequest} req - pids: comma-separated place IDs
 * @returns {NextResponse} 200 { success, data: { thumbnails: {[pid]: imageUrl} } } | 4xx | 5xx
 */
export async function handle_roblox_thumbnails(req: NextRequest): Promise<NextResponse> {

  const ip   = middleware.get_client_ip(req)
  const rl   = rate_limit.check_rate_limit(`roblox_thumbnails:${ip}`, __rl_api_public.window_ms, __rl_api_public.max)
  const hdrs = rate_limit.rate_limit_headers(__rl_api_public.max, rl.remaining, rl.reset_ms)

  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Rate limit exceeded', 'RATE_LIMIT'), { status: 429, headers: hdrs })
  }

  const pids_param = req.nextUrl.searchParams.get('pids')
  if (!pids_param) {
    return NextResponse.json(models.err_response('Missing pids', 'VALIDATION'), { status: 400, headers: hdrs })
  }

  // - validate — only allow numeric IDs - \\
  const pids = pids_param.split(',').filter(p => /^\d+$/.test(p.trim())).map(p => p.trim())
  if (!pids.length) {
    return NextResponse.json(models.err_response('Invalid pids', 'VALIDATION'), { status: 400, headers: hdrs })
  }

  // - cap batch size so a single caller can't request 10k IDs in one shot - \\
  if (pids.length > 50) {
    return NextResponse.json(models.err_response('Too many pids — cap is 50', 'VALIDATION'), { status: 400, headers: hdrs })
  }

  try {
    const url  = `${__roblox_thumbs_url}?placeIds=${pids.join(',')}&returnPolicy=PlaceHolder&size=150x150&format=Png&isCircular=false`
    const res  = await fetch(url, { next: { revalidate: 3600 } })
    const json = await res.json() as {
      data: { targetId: number; state: string; imageUrl: string }[]
    }

    const thumbnails: Record<string, string> = {}
    for (const entry of json.data ?? []) {
      if (entry.state === 'Completed' && entry.imageUrl) {
        thumbnails[String(entry.targetId)] = entry.imageUrl
      }
    }

    return NextResponse.json(
      models.ok_response({ thumbnails }),
      {
        headers: {
          ...hdrs,
          'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
        },
      },
    )
  } catch {
    return NextResponse.json(models.err_response('Upstream failed', 'UPSTREAM_ERROR'), { status: 502, headers: hdrs })
  }

}
