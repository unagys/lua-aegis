import { NextRequest, NextResponse } from 'next/server'
import * as reward_clicks              from '@core/database/dal/reward_clicks'
import { check_cron_auth }              from '../_auth'

// - reward_clicks purge — MANUAL TRIGGER ONLY. the scheduled run lives in pg_cron (see migration  - \\
// - 060_rewards_cost_round2.sql); this endpoint exists so you can ad-hoc purge during testing       - \\
// - without waiting for the daily tick.                                                              - \\
// -                                                                                                    - \\
// - retention default = 30 days. all read look-backs (cooldown, blacklist, cap) max out well under    - \\
// - 30d, and reward_analytics_daily is the pre-aggregated source of truth for trends — older raw      - \\
// - rows have no remaining query value. reward_completions auto-cascade via FK ON DELETE CASCADE.      - \\
// -                                                                                                     - \\
// - status filter (completed | abandoned | blocked) ensures in_progress rows are never touched —       - \\
// - the janitor cron flips stale ones to abandoned first.                                                - \\

const __DEFAULT_DAYS_TO_KEEP = 30

/**
 * @description GET /api/cron/reward-clicks-purge — purge old finished click rows. accepts ?days=N
 *   to override the default retention. auth via X-Cron-Secret OR Authorization: Bearer.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function GET(req: NextRequest): Promise<NextResponse> {

  if (!check_cron_auth(req)) {
    return new NextResponse('unauthorized', { status: 401 })
  }

  const days_param = req.nextUrl.searchParams.get('days')
  const days       = days_param ? Math.max(1, Number(days_param)) : __DEFAULT_DAYS_TO_KEEP
  if (!Number.isFinite(days)) {
    return NextResponse.json({ error: 'days must be a number' }, { status: 400 })
  }

  try {
    const deleted = await reward_clicks.click_purge_old(days)
    return NextResponse.json({ deleted, days_to_keep: days })
  } catch (e) {
    console.log('[ - REWARD_CLICKS PURGE - ] failed', (e as Error).message)
    return NextResponse.json({ error: 'purge_failed' }, { status: 500 })
  }

}
