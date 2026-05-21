import { NextRequest }                          from 'next/server'
import { handle_system_checkmasiidupapakaga }   from '@/controller/v3/system/v3.system_checkmasiidupapakaga.controller'

export async function GET(req: NextRequest) {
  return handle_system_checkmasiidupapakaga(req)
}
