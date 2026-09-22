import { NextRequest } from 'next/server'
import { a7mc_update_broker } from '@/controller/internal/a7mc_update.controller'

/**
 * @description Handle the private A7MC release finalize operation.
 * @param req Incoming request.
 * @returns Verified release receipt.
 */
export async function POST(req: NextRequest) {

  return a7mc_update_broker(req, 'finalize')

}
