import { NextRequest }                from 'next/server'
import { handle_keys_validate }       from '@/controller/v3/keys/v3.keys_validate.controller'

export async function POST(req: NextRequest) {
  return handle_keys_validate(req)
}

