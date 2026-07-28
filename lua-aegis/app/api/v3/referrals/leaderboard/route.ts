import { NextRequest }                from 'next/server'
import { handle_referral_leaderboard } from '@/controller/v3/referrals/v3.referrals.controller'

export async function GET(req: NextRequest) { return handle_referral_leaderboard(req) }
