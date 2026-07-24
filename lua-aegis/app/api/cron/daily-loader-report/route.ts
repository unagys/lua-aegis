import { NextRequest }                  from 'next/server'
import { handle_daily_loader_report }   from '@/controller/cron/daily_loader_report.controller'
import { check_cron_auth }              from '../_auth'

export async function GET(req: NextRequest) {
  return handle_daily_loader_report(req, check_cron_auth)
}
