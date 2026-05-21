import { NextRequest }          from 'next/server'
import { handle_keys_check }    from '@/controller/v3/keys/v3.keys_check.controller'

export async function GET(req: NextRequest) {
  return handle_keys_check(req)
}
