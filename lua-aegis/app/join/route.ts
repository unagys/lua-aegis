import { NextRequest, NextResponse } from 'next/server'
import { set_referral_cookie }       from '@core/security/cookies'

// - GET /join?ref=<code> — referral entry point. stashes the share code in the __atmc__ref cookie so - \\
// - it survives the Discord OAuth round-trip, then sends the visitor STRAIGHT to the sign-up tab       - \\
// - (/login?tab=signup opens the create-account form). an invalid/absent code still lands on sign-up,  - \\
// - just without a cookie set.                                                                          - \\

// - matches the share-code alphabet (unambiguous uppercase + 2-9); length-tolerant in case the code   - \\
// - length is tuned later. an unknown code simply fails to resolve at signup — no harm in accepting it. - \\
const __code_re = /^[A-Z2-9]{4,16}$/

export async function GET(req: NextRequest): Promise<NextResponse> {

  const code = (req.nextUrl.searchParams.get('ref') ?? '').trim().toUpperCase()
  const res  = NextResponse.redirect(new URL('/login?tab=signup', req.url))

  if (__code_re.test(code)) set_referral_cookie(res, code)
  return res

}
