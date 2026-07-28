import { NextRequest }              from 'next/server'
import { handle_store_overview }    from '@/controller/v3/store/v3.store_overview.controller'

export async function GET(req: NextRequest) {
  return handle_store_overview(req)
}
