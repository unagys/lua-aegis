import { NextRequest } from 'next/server'
import { handle_referral_affiliate_ledger } from '@/controller/v3/referrals/v3.referral_affiliate.controller'

/**
 * @description return the authenticated affiliate cash ledger.
 * @param {NextRequest} req
 * @returns {ReturnType<typeof handle_referral_affiliate_ledger>}
 */
export async function GET(req: NextRequest) {

  return handle_referral_affiliate_ledger(req)

}
