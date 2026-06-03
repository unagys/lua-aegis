import { NextRequest }                    from 'next/server'
import { handle_exec_fingerprint_logs }   from '@/controller/v3/sync/v3.exec_fingerprint_logs.controller'

export async function GET(req: NextRequest) {

  return handle_exec_fingerprint_logs(req)

}
