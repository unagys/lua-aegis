import { cookies }   from 'next/headers'
import { jwtVerify } from 'jose'
import { req_secret } from '@/lib/env'
import type { session_user } from '@/components/layout/layout_components'

// - decode JWT session cookie on the server — used by root layout for SSR topbar - \\

/**
 * @description read and verify the JWT session cookie, return user or null
 * @returns {Promise<session_user | null>}
 */
export async function get_session_user(): Promise<session_user | null> {
  try {
    const jar   = await cookies()
    const token = jar.get('__atmc__sess__')?.value
    if (!token) return null

    const secret      = new TextEncoder().encode(req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] })

    return {
      sub       : payload.sub                   as string,
      discord_id: (payload as any).discord_id   ?? (payload.sub as string),
      username  : (payload as any).username     ?? (payload.sub as string),
      handle    : (payload as any).handle       ?? null,
      email     : (payload as any).email        ?? null,
      avatar    : (payload as any).avatar       ?? null,
      // - migration 109: resolved avatar url (custom upload → discord → default template) for the SSR - \\
      // - topbar paint, so the hero avatar renders correct on first byte (no /auth/me flash).          - \\
      avatar_url: (payload as any).avatar_url    ?? null,
      role      : (payload as any).role         ?? 'member',
      exp_unix  : typeof (payload as any).exp_unix === 'number' ? (payload as any).exp_unix : 0,
    }
  } catch {
    return null
  }
}
