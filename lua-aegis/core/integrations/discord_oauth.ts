// - bounded Discord OAuth fetch retry for transient upstream failures. - \\

import type { NextRequest }          from 'next/server'
import * as request_guard            from '@core/security/requestGuard'

const __discord_fetch_attempts       = 2
const __discord_fetch_timeout_ms     = 5_000
const __discord_retry_delay_ms       = 200
const __discord_retry_after_cap_ms   = 5_000

function __sleep(ms: number): Promise<void> {

  return new Promise(resolve => setTimeout(resolve, ms))

}

function __retry_after_ms(res: Response): number | null {

  const raw = res.headers.get('retry-after')?.trim()
  if (!raw) return __discord_retry_delay_ms

  const seconds = Number(raw)
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds * 1000))

  const retry_at = Date.parse(raw)
  if (!Number.isFinite(retry_at)) return __discord_retry_delay_ms
  return Math.max(0, retry_at - Date.now())

}

function __retry_delay_for(res: Response): number | null {

  if (res.status === 429) {
    const delay = __retry_after_ms(res)
    return delay !== null && delay <= __discord_retry_after_cap_ms ? delay : null
  }
  if (res.status >= 500 && res.status <= 599) return __discord_retry_delay_ms
  return null

}

/**
 * @description resolve the trusted client IP for an OAuth request without letting a deployment
 *   configuration exception escape as a framework 500. returns null after logging the server-side
 *   reason so the caller can fail closed through its normal OAuth error redirect.
 * @param {NextRequest} req
 * @param {string} context - server-controlled log context
 * @returns {string | null}
 */
export function resolve_discord_oauth_client_ip(req: NextRequest, context: string): string | null {

  try {
    return request_guard.get_client_ip(req)
  } catch (error) {
    console.error(`[ - DISCORD_OAUTH - ] client IP resolution failed at ${context}:`, (error as Error).message)
    return null
  }

}

/**
 * @description fetch a fixed Discord OAuth endpoint with one bounded retry for network failures,
 *   429 responses whose Retry-After fits the request budget, and 5xx responses. other 4xx responses
 *   are returned immediately because OAuth authorization codes are single-use and client errors do
 *   not become valid when replayed.
 * @param {string | URL} input - server-controlled Discord API URL
 * @param {RequestInit} init
 * @returns {Promise<Response>}
 */
export async function fetch_discord_oauth(input: string | URL, init: RequestInit = {}): Promise<Response> {

  let last_error: unknown = new Error('Discord OAuth request failed')

  for (let attempt = 0; attempt < __discord_fetch_attempts; attempt += 1) {
    try {
      const res = await fetch(input, {
        ...init,
        cache : 'no-store',
        signal: AbortSignal.timeout(__discord_fetch_timeout_ms),
      })
      const delay = __retry_delay_for(res)
      if (delay === null || attempt === __discord_fetch_attempts - 1) return res
      await res.body?.cancel().catch(() => {})
      await __sleep(delay)
    } catch (error) {
      last_error = error
      if (attempt === __discord_fetch_attempts - 1) throw error
      await __sleep(__discord_retry_delay_ms)
    }
  }

  throw last_error

}
