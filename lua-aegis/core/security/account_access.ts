// - account read-only / plan-expiry gate — shared by middleware (cookie writes) + api_key_gate     - \\
// - (bot writes). when an account's paid period has lapsed the whole account goes READ-ONLY: every  - \\
// - state-changing request (POST/PUT/PATCH/DELETE) is rejected with 402 PLAN_EXPIRED until renewal.  - \\
// - source of truth is accounts.expiry_date_unix (unix seconds; 0 = never expires, e.g. free tier).  - \\

import { NextResponse } from 'next/server'
import * as models      from '@/models'

// - error envelope constants reused on both enforcement paths so the client can branch on a single - \\
// - code. 402 mirrors the existing UPGRADE_REQUIRED convention for "you must pay to proceed".        - \\
export const __plan_expired_code    = 'PLAN_EXPIRED'
export const __plan_expired_message = 'Your plan has expired — the account is read-only. Renew to make changes.'

/**
 * @description whether an account is past its paid window (read-only). expiry of 0 means "never
 *   expires" (free / grandfathered) and is therefore never read-only.
 * @param {number | null | undefined} expiry_date_unix - accounts.expiry_date_unix (unix seconds)
 * @param {number}                    now_s            - current time in unix seconds (override for tests)
 * @returns {boolean}
 */
export function is_account_expired(
  expiry_date_unix: number | null | undefined,
  now_s = Math.floor(Date.now() / 1000),
): boolean {

  return typeof expiry_date_unix === 'number' && expiry_date_unix > 0 && now_s > expiry_date_unix

}

/**
 * @description standard 402 response for a write blocked by an expired plan.
 * @param {Record<string, string>} hdrs - optional headers to forward (rate-limit etc.)
 * @returns {NextResponse}
 */
export function plan_expired_response(hdrs?: Record<string, string>): NextResponse {

  return NextResponse.json(
    models.err_response(__plan_expired_message, __plan_expired_code),
    { status: 402, headers: hdrs },
  )

}

// - account ban gate — a suspended account (accounts.status='banned', migration 077) is blocked from - \\
// - every api_key call + dashboard login. set/cleared by the management bot's /account ban|unban.     - \\
export const __account_banned_code    = 'ACCOUNT_BANNED'
export const __account_banned_message = 'This account has been suspended.'

/**
 * @description whether an account is suspended.
 * @param {string | null | undefined} status - accounts.status
 * @returns {boolean}
 */
export function is_account_banned(status: string | null | undefined): boolean {

  return status === 'banned'

}

/**
 * @description standard 403 response for a request blocked by a banned account.
 * @param {Record<string, string>} hdrs - optional headers to forward (rate-limit etc.)
 * @returns {NextResponse}
 */
export function account_banned_response(hdrs?: Record<string, string>): NextResponse {

  return NextResponse.json(
    models.err_response(__account_banned_message, __account_banned_code),
    { status: 403, headers: hdrs },
  )

}
