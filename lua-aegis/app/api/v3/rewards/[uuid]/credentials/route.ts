import { NextRequest } from 'next/server'
import { handle_credentials_list,
         handle_credential_create } from '@/controller/v3/rewards/v3.rewards_crud.controller'

export async function GET(
  req    : NextRequest,
  context: { params: Promise<{ uuid: string }> },
) {
  return handle_credentials_list(req, await context.params)
}

export async function POST(
  req    : NextRequest,
  context: { params: Promise<{ uuid: string }> },
) {
  return handle_credential_create(req, await context.params)
}
