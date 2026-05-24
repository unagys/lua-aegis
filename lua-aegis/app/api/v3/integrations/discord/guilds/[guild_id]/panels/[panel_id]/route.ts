import { NextRequest }                       from 'next/server'
import { handle_panel_patch,
         handle_panel_delete }               from '@/controller/v3/integrations/v3.discord_panel.controller'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ guild_id: string; panel_id: string }> }) {
  const { guild_id, panel_id } = await params
  return handle_panel_patch(req, guild_id, panel_id)
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ guild_id: string; panel_id: string }> }) {
  const { guild_id, panel_id } = await params
  return handle_panel_delete(req, guild_id, panel_id)
}
