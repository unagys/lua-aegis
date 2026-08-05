import { NextRequest } from 'next/server'
import { handle_affiliate_operator_get,
         handle_affiliate_operator_patch } from '@/controller/v3/sync/v3.affiliate.controller'

/**
 * @description load the operator affiliate queue.
 * @param {NextRequest} req
 * @returns {ReturnType<typeof handle_affiliate_operator_get>}
 */
export async function GET(req: NextRequest) {

  return handle_affiliate_operator_get(req)

}

/**
 * @description mutate an operator affiliate queue item.
 * @param {NextRequest} req
 * @returns {ReturnType<typeof handle_affiliate_operator_patch>}
 */
export async function PATCH(req: NextRequest) {

  return handle_affiliate_operator_patch(req)

}
