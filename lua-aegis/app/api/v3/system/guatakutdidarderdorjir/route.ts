import { NextRequest }                              from 'next/server'
import { handle_system_guatakutdidarderdorjir }     from '@/controller/v3/system/v3.system_guatakutdidarderdorjir.controller'

export async function GET(req: NextRequest) {
  return handle_system_guatakutdidarderdorjir(req)
}
