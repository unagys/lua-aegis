import type { NextRequest } from 'next/server'
import * as env              from '@/lib/env'

// - shared cron auth. accepts either:                                                          - \\
// -   1. X-Cron-Secret: <CRON_SECRET>  — used by Railway / custom schedulers                    - \\
// -   2. Authorization: Bearer <CRON_SECRET> — used by Vercel Cron (the only format it sends)  - \\
// - both routes through req_secret so unset env yields the documented dev fallback.             - \\

/**
 * @description verify a /api/cron/* request carries a valid cron secret. returns true if any
 *   of the supported headers carry the configured CRON_SECRET value.
 * @param {NextRequest} req
 * @returns {boolean}
 */
export function check_cron_auth(req: NextRequest): boolean {

  const expected = env.req_secret(
    'CRON_SECRET',
    'dev-cron-secret-change-me-0000000000000000000000000000000000000000',
  )

  const header_value = req.headers.get('x-cron-secret') ?? ''
  if (header_value === expected) return true

  const auth = req.headers.get('authorization') ?? ''
  if (auth === `Bearer ${expected}`) return true

  return false

}
