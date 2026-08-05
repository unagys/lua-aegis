import { NextRequest } from 'next/server'
import { handle_referral_affiliate_apply } from '@/controller/v3/referrals/v3.referral_affiliate.controller'

/**
 * @description submit an affiliate application.
 * @param {NextRequest} req
 * @returns {ReturnType<typeof handle_referral_affiliate_apply>}
 */
export async function POST(req: NextRequest) {

  return handle_referral_affiliate_apply(req)

}
