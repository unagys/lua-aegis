import { NextRequest }         from 'next/server'
import { handle_daily_report } from '@/controller/cron/daily_report.controller'
import { check_cron_auth }     from '../_auth'

// - legacy path kept alive on purpose: the VPS cron still points here. it now serves the same daily - \\
// - report as /api/cron/daily-report. remove once the crontab entry is switched over.               - \\
export async function GET(req: NextRequest) {
  return handle_daily_report(req, check_cron_auth)
}
