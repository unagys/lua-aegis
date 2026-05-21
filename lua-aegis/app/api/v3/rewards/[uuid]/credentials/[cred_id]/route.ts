import { NextRequest } from 'next/server'
import { handle_credential_update,
         handle_credential_delete } from '@/controller/v3/rewards/v3.rewards_crud.controller'

export async function PUT(
  req    : NextRequest,
  context: { params: Promise<{ uuid: string; cred_id: string }> },
) {
  return handle_credential_update(req, await context.params)
}

export async function DELETE(
  req    : NextRequest,
  context: { params: Promise<{ uuid: string; cred_id: string }> },
) {
  return handle_credential_delete(req, await context.params)
}
