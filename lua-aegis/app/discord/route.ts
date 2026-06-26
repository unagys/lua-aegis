import { NextResponse, connection } from 'next/server'

// - vanity short link served on the redirect subdomain: redirect.luaegis.net/discord → discord.gg/qeMAFDWrn6. - \\
// -  one place to change the invite if it ever rotates — every "Join our Discord" CTA on the marketing      - \\
// -  surface and bot copy points at this URL, not the raw discord.gg link.                                   - \\
// -                                                                                                            - \\
// - middleware routes this path:                                                                                - \\
// -  - on redirect.luaegis.net → handled here (302 to the invite)                                                - \\
// -  - on luaegis.net          → 301 to redirect.luaegis.net/discord (backward-compat for old pasted links)      - \\
// -  - on any other subdomain   → 404 (path-host mismatch)                                                       - \\

const __DISCORD_INVITE = 'https://discord.gg/qeMAFDWrn6'

// - cacheComponents rejects `export const dynamic`. connection() is the equivalent: it forces the   - \\
// - redirect to be evaluated per request — keeps room to add referer logging / a/b destinations      - \\
// - later without an export-static surprise.                                                          - \\

/**
 * @description redirect to the public Discord invite. uses 302 (not 301) so we can swap the invite later
 *  without cached redirects pinning users to a dead URL.
 * @returns {Promise<NextResponse>}
 */
export async function GET(): Promise<NextResponse> {

  await connection()

  return NextResponse.redirect(__DISCORD_INVITE, 302)

}
