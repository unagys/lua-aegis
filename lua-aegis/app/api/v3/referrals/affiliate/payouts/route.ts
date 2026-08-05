import { NextRequest } from 'next/server'
import { handle_referral_affiliate_payout } from '@/controller/v3/referrals/v3.referral_affiliate.controller'

/**
 * @description reserve an authenticated affiliate payout.
 * @param {NextRequest} req
 * @returns {ReturnType<typeof handle_referral_affiliate_payout>}
 */
export async function POST(req: NextRequest) {

  return handle_referral_affiliate_payout(req)

}
