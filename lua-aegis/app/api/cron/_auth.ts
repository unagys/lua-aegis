import type { NextRequest } from 'next/server'
import { timingSafeEqual }  from 'node:crypto'
import * as env              from '@/lib/env'

// - shared cron auth. accepts either:                                                          - \\
// -   1. X-Cron-Secret: <CRON_SECRET>  — used by Railway / custom schedulers                    - \\
// -   2. Authorization: Bearer <CRON_SECRET> — used by Vercel Cron (the only format it sends)  - \\
// - both routes through req_secret so unset env yields the documented dev fallback.             - \\

// - L-3 fix: constant-time compare for the cron secret. `===` short-circuits on first differing - \\
// - byte → leaks a per-byte timing oracle that an attacker on the network path can use to peel   - \\
// - the secret one byte at a time. timingSafeEqual XORs over the full length. length pre-check    - \\
// - is fine to leak: CRON_SECRET length is fixed and not a brute-force factor.                    - \\
function __ct_equal(a: string, b: string): boolean {

  if (a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))

}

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
  if (__ct_equal(header_value, expected)) return true

  const auth = req.headers.get('authorization') ?? ''
  if (__ct_equal(auth, `Bearer ${expected}`)) return true

  return false

}
