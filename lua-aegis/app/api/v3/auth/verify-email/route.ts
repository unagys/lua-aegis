import { NextRequest }                  from 'next/server'
import { handle_auth_verify_email,
         handle_auth_verify_email_post } from '@/controller/v3/auth/v3.auth_verify_email.controller'

export async function GET(req: NextRequest) {
  return handle_auth_verify_email(req)
}

export async function POST(req: NextRequest) {
  return handle_auth_verify_email_post(req)
}
