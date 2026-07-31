import { NextRequest }             from 'next/server'
import { handle_invite_reverse }   from '@/controller/v3/invites/v3.invite_reverse.controller'

export async function POST(
  req    : NextRequest,
  context: { params: Promise<{ project_uuid: string }> },
) {
  return handle_invite_reverse(req, await context.params)
}
