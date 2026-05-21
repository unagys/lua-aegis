import { NextRequest }               from 'next/server'
import { handle_keys_revoke }        from '@/controller/v3/keys/v3.keys_revoke.controller'

export async function POST(req: NextRequest) {
  return handle_keys_revoke(req)
}

