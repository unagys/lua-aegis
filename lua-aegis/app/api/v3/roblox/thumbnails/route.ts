import { NextRequest }                  from 'next/server'
import { handle_roblox_thumbnails }     from '@/controller/v3/roblox/v3.roblox_thumbnails.controller'

export async function GET(req: NextRequest) {
  return handle_roblox_thumbnails(req)
}
