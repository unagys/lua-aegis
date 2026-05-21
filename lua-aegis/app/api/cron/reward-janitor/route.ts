import { NextRequest, NextResponse } from 'next/server'
import * as reward_clicks            from '@core/database/dal/reward_clicks'
import { check_cron_auth }            from '../_auth'

// - reward janitor — MANUAL TRIGGER ONLY. the scheduled every-5-min run lives in pg_cron (see   - \\
// - migration 060_rewards_cost_round2.sql); this endpoint exists so you can force-sweep stale     - \\
// - in_progress rows ad-hoc during testing.                                                        - \\
// -                                                                                                 - \\
// - flips stale in_progress clicks to status='abandoned' so the analytics chart's "Canceled         - \\
// - Checkpoint" counter has authoritative data and rows don't accumulate indefinitely.               - \\
// -                                                                                                   - \\
// - auth accepts either X-Cron-Secret or Authorization: Bearer header (see _auth.ts).                  - \\

const __STALE_CUTOFF_S = 70 * 60   // - matches Luarmor's 70-min SLA + our shape_live_analytics const - \\

/**
 * @description GET /api/cron/reward-janitor — runs the abandonment sweep. requires a valid
 *   CRON_SECRET via X-Cron-Secret OR Authorization: Bearer. returns `{ updated: <n> }`.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function GET(req: NextRequest): Promise<NextResponse> {

  if (!check_cron_auth(req)) {
    return new NextResponse('unauthorized', { status: 401 })
  }

  try {
    const updated = await reward_clicks.click_mark_abandoned_stale(__STALE_CUTOFF_S)
    return NextResponse.json({ updated })
  } catch (e) {
    console.log('[ - REWARDS JANITOR - ] failed', (e as Error).message)
    return NextResponse.json({ error: 'janitor_failed' }, { status: 500 })
  }

}
