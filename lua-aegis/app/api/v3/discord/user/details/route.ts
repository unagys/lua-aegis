import { NextRequest }                    from 'next/server'
import { handle_discord_users_batch }     from '@/controller/v3/discord/v3.discord_user.controller'

// - static segment "details" wins over the sibling [discord_id] dynamic route in Next.js routing - \\
export async function POST(req: NextRequest) {
  return handle_discord_users_batch(req)
}
