import { NextRequest }                       from 'next/server'
import { handle_guild_detail,
         handle_guild_patch,
         handle_guild_logout }               from '@/controller/v3/integrations/v3.discord_guild.controller'

export async function GET(req: NextRequest, { params }: { params: Promise<{ guild_id: string }> }) {
  const { guild_id } = await params
  return handle_guild_detail(req, guild_id)
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ guild_id: string }> }) {
  const { guild_id } = await params
  return handle_guild_patch(req, guild_id)
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ guild_id: string }> }) {
  const { guild_id } = await params
  return handle_guild_logout(req, guild_id)
}
