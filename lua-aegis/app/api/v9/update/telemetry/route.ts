import { NextRequest } from 'next/server'
import { handle_a7mc_update } from '@/controller/v9/v9.a7mc.controller'

/**
 * @description Handle authenticated desktop update telemetry.
 * @param req Incoming desktop request.
 * @returns Authenticated update response.
 */
export async function POST(req: NextRequest) {

  return handle_a7mc_update(req, 'update_telemetry')

}
