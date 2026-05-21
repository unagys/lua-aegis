import { NextRequest }                    from 'next/server'
import { handle_analytics_overview }      from '@/controller/v3/analytics/v3.analytics_overview.controller'

export async function GET(req: NextRequest) {
  return handle_analytics_overview(req)
}

