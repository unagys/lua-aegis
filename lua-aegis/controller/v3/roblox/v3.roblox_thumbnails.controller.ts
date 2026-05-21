import { NextRequest, NextResponse } from 'next/server'

// - roblox game icon thumbnail proxy — avoids CORS from client - \\
const __roblox_thumbs_url = 'https://thumbnails.roblox.com/v1/places/gameicons'

/**
 * @description GET /api/v3/roblox/thumbnails?pids=123,456 — batch-fetch game icon URLs
 *   from the Roblox thumbnails API and return a pid→imageUrl map.
 * @param {NextRequest} req - pids: comma-separated place IDs
 * @returns {NextResponse} 200 { [pid: string]: string } | 400 | 502
 */
export async function handle_roblox_thumbnails(req: NextRequest): Promise<NextResponse> {

  const pids_param = req.nextUrl.searchParams.get('pids')
  if (!pids_param) {
    return NextResponse.json({ error: 'missing pids' }, { status: 400 })
  }

  // - validate — only allow numeric IDs - \\
  const pids = pids_param.split(',').filter(p => /^\d+$/.test(p.trim())).map(p => p.trim())
  if (!pids.length) {
    return NextResponse.json({ error: 'invalid pids' }, { status: 400 })
  }

  try {
    const url  = `${__roblox_thumbs_url}?placeIds=${pids.join(',')}&returnPolicy=PlaceHolder&size=150x150&format=Png&isCircular=false`
    const res  = await fetch(url, { next: { revalidate: 3600 } })
    const json = await res.json() as {
      data: { targetId: number; state: string; imageUrl: string }[]
    }

    const result: Record<string, string> = {}
    for (const entry of json.data ?? []) {
      if (entry.state === 'Completed' && entry.imageUrl) {
        result[String(entry.targetId)] = entry.imageUrl
      }
    }

    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400' },
    })
  } catch {
    return NextResponse.json({ error: 'upstream failed' }, { status: 502 })
  }

}
