import { NextRequest, NextResponse } from 'next/server'
import * as reward_analytics         from '@core/database/dal/reward_analytics'
import { check_cron_auth }            from '../_auth'

// - nightly analytics rollup — MANUAL TRIGGER ONLY. the scheduled run lives in pg_cron (see   - \\
// - migration 060_rewards_cost_round2.sql); this endpoint exists so you can re-run a specific  - \\
// - date ad-hoc via ?date=YYYY-MM-DD without waiting for the next tick.                          - \\
// -                                                                                              - \\
// - computes reward_analytics_daily rows for yesterday's clicks and upserts (idempotent on       - \\
// - (reward_id, date)). dashboard reads from this table instead of running an aggregate over     - \\
// - reward_clicks per GET.                                                                        - \\
// -                                                                                                - \\
// - auth accepts X-Cron-Secret OR Authorization: Bearer.                                           - \\

/**
 * @description GET /api/cron/analytics-rollup — calls rollup_reward_analytics_daily() for
 *   yesterday's data. accepts optional ?date=YYYY-MM-DD to rerun a specific day.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function GET(req: NextRequest): Promise<NextResponse> {

  if (!check_cron_auth(req)) return new NextResponse('unauthorized', { status: 401 })

  const for_date = req.nextUrl.searchParams.get('date') ?? undefined

  try {
    const rows = await reward_analytics.analytics_run_rollup(for_date)
    return NextResponse.json({ rows, for_date: for_date ?? 'yesterday' })
  } catch (e) {
    console.log('[ - ANALYTICS ROLLUP - ] failed', (e as Error).message)
    return NextResponse.json({ error: 'rollup_failed' }, { status: 500 })
  }

}
