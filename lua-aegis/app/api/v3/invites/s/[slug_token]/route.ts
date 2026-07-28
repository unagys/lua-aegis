import { NextRequest }        from 'next/server'
import { handle_invite_info } from '@/controller/v3/invites/v3.invite_public.controller'

export async function GET(
  req    : NextRequest,
  context: { params: Promise<{ slug_token: string }> },
) {
  return handle_invite_info(req, await context.params)
}
