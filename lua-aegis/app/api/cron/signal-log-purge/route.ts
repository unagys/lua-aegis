import { NextRequest, NextResponse } from 'next/server'
import * as signal_log                 from '@core/database/dal/reward_signal_log'
import { check_cron_auth }              from '../_auth'

// - reward_signal_log purge — MANUAL TRIGGER ONLY. the scheduled run lives in pg_cron (see       - \\
// - migration 059_rewards_purge_pg_cron.sql); this endpoint exists so you can ad-hoc purge during  - \\
// - testing without waiting for the daily tick. controller writes only triggered rows by default   - \\
// - (verbose mode behind SIGNAL_LOG_VERBOSE=1), so shadow noise no longer accumulates here.          - \\
// -                                                                                                   - \\
// - retention default = 14 days. enough to keep a forensics window for recent blocks; verbose tuning - \\
// - runs are short-lived so they don't need 30-day storage. override via ?days=N.                    - \\

const __DEFAULT_DAYS_TO_KEEP = 14

/**
 * @description GET /api/cron/signal-log-purge — purge old probe rows. accepts ?days=N to override
 *   the default retention. auth via X-Cron-Secret OR Authorization: Bearer.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>}
 */
export async function GET(req: NextRequest): Promise<NextResponse> {

  if (!check_cron_auth(req)) {
    return new NextResponse('unauthorized', { status: 401 })
  }

  const days_param = req.nextUrl.searchParams.get('days')
  const days = days_param ? Math.max(1, Number(days_param)) : __DEFAULT_DAYS_TO_KEEP
  if (!Number.isFinite(days)) {
    return NextResponse.json({ error: 'days must be a number' }, { status: 400 })
  }

  try {
    const deleted = await signal_log.signal_log_purge_old(days)
    return NextResponse.json({ deleted, days_to_keep: days })
  } catch (e) {
    console.log('[ - SIGNAL_LOG PURGE - ] failed', (e as Error).message)
    return NextResponse.json({ error: 'purge_failed' }, { status: 500 })
  }

}
