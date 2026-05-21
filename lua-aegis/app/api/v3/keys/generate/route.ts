import { NextRequest }                 from 'next/server'
import { handle_keys_generate }        from '@/controller/v3/keys/v3.keys_generate.controller'

export async function POST(req: NextRequest) {
  return handle_keys_generate(req)
}

