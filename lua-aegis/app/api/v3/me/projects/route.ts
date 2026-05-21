import { NextRequest }           from 'next/server'
import { handle_me_projects }   from '@/controller/v3/me/v3.bot_me.controller'

export async function GET(req: NextRequest) {
  return handle_me_projects(req)
}
