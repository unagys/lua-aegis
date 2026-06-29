import { NextRequest, NextResponse }      from 'next/server'
import * as jose                          from 'jose'
import * as rate_limit                    from '@core/security/rateLimit'
import * as models                        from '@/models'
import * as cookies                       from '@core/security/cookies'
import * as csrf_token_mint               from '@core/security/csrf_token'
import * as env                           from '@/lib/env'
import { verify_cookie }                  from '@core/security/cookie_session'
import { account_by_id, account_update }  from '@core/database/dal/accounts'
import { upload_avatar, delete_avatar }   from '@core/storage/r2'
import { resolve_avatar_url }             from '@/lib/account_avatar'

// - 512 KB ceiling. the client crops to a 256² webp (~15-30 KB at q0.8); 512 KB is generous headroom   - \\
// - for a png/jpeg fallback while HARD-bounding R2 storage per avatar regardless of which client wrote  - \\
// - it — a non-standard client can never park a multi-MB image in the bucket.                           - \\
const __max_avatar_bytes      = 512 * 1024
// - only these raster types are accepted, validated by MAGIC BYTES below (never the declared mime).    - \\
const __accepted_avatar_mimes = new Set(['image/webp', 'image/png', 'image/jpeg'])

/**
 * @description sniff an image's real type from its leading bytes. the multipart Content-Type is
 *   attacker-controlled, so we recognise only known raster signatures — this is what blocks an SVG
 *   (script-bearing), an html polyglot, or a renamed binary from being stored + served as an avatar.
 * @param {Buffer} buf - the uploaded bytes
 * @returns {string | null} the canonical mime, or null when unrecognised
 */
function __sniff_image_mime(buf: Buffer): string | null {

  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (buf.length >= 8  && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf.length >= 3  && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  return null

}

/**
 * @description re-mint the session cookie with a fresh avatar_url claim after an avatar change, so the
 *   SSR topbar paint + the next middleware pass see the new avatar without waiting for /auth/me. patches
 *   ONLY avatar_url onto the existing (already-verified) payload, preserving provider / secured / etc.
 * @param {NextRequest}  req
 * @param {NextResponse} res
 * @param {string}       avatar_url - the resolved avatar url to stamp into the session
 * @returns {Promise<void>}
 */
async function __remint_avatar_session(req: NextRequest, res: NextResponse, avatar_url: string): Promise<void> {

  const token = req.cookies.get('__atmc__sess__')?.value
  if (!token) return

  try {
    const secret      = new TextEncoder().encode(env.req_secret('JWT_SECRET', 'dev-secret-change-me'))
    const { payload } = await jose.jwtVerify(token, secret, { algorithms: ['HS256'] })
    const { iat: _iat, exp: _exp, token_type: _tt, ...claims } = payload as Record<string, unknown>
    const __np         = { ...claims, avatar_url }
    const [__at, __rt] = await Promise.all([
      cookies.mint_access_token(__np),
      cookies.mint_refresh_token({ ...__np, token_type: 'refresh' }),
    ])
    cookies.set_session_cookies(res, __at, __rt)
    res.headers.set('X-CSRF-Token', await csrf_token_mint.mint_csrf(claims.sub as string))
  } catch {
    // - non-fatal: the response body already carries the fresh avatar_url for the client to apply. - \\
  }

}

/**
 * @description POST /api/v3/me/avatar — set the signed-in account's custom avatar. accepts a multipart
 *   `file` part (an already-cropped square from the client), validates it by magic bytes + size, uploads
 *   it to the private R2 bucket, persists the relative serve url on the account, and re-mints the session.
 *   SECURITY: cookie session ONLY (verify_cookie, never a Bearer header). middleware excludes /me/avatar
 *   from the bot-route Bearer bypass, so a bot api_key can't change another account's avatar, and CSRF
 *   is enforced on the cookie path.
 * @param {NextRequest} req
 * @returns {NextResponse} 200 | 400 | 401 | 413 | 415 | 422 | 429 | 502
 */
export async function handle_me_set_avatar(req: NextRequest): Promise<NextResponse> {

  const user_id = await verify_cookie(req)
  if (!user_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401 })
  }

  // - per-account brake — each write hits R2, so cap churn independent of source IP. - \\
  const rl = rate_limit.check_rate_limit(rate_limit.rl_key_credential('set_avatar', user_id), 60_000, 12)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Too many changes — try again shortly', 'RATE_LIMIT'), { status: 429 })
  }

  let form: FormData
  try { form = await req.formData() }
  catch { return NextResponse.json(models.err_response('Invalid upload', 'BAD_REQUEST'), { status: 400 }) }

  const file = form.get('file')
  if (!(file instanceof File)) {
    return NextResponse.json(models.err_response('No image provided', 'VALIDATION'), { status: 422 })
  }
  if (file.size > __max_avatar_bytes) {
    return NextResponse.json(models.err_response('Image is too large (max 512 KB)', 'TOO_LARGE'), { status: 413 })
  }

  const buf = Buffer.from(await file.arrayBuffer())
  // - re-check post-read (a declared size can lie) before touching storage. - \\
  if (buf.length === 0 || buf.length > __max_avatar_bytes) {
    return NextResponse.json(models.err_response('Image is too large (max 512 KB)', 'TOO_LARGE'), { status: 413 })
  }
  const mime = __sniff_image_mime(buf)
  if (!mime || !__accepted_avatar_mimes.has(mime)) {
    return NextResponse.json(models.err_response('Unsupported image — use PNG, JPEG or WebP', 'UNSUPPORTED_TYPE'), { status: 415 })
  }

  // - deterministic per-account key overwrites any previous avatar (no orphan objects). - \\
  try {
    await upload_avatar(user_id, buf, mime)
  } catch (err) {
    console.error('[ - ME AVATAR - ] upload failed:', err)
    return NextResponse.json(models.err_response('Could not save your avatar — try again', 'STORAGE_ERROR'), { status: 502 })
  }

  // - absolute cdn url in prod (the custom domain serves the public bucket directly — zero app reads),  - \\
  // - relative in dev (app /avatars/[id] proxy). the ?v stamp busts the cdn edge cache on every change.  - \\
  const __avatar_url = `${env.env.r2_public_url}/avatars/${user_id}?v=${Date.now()}`
  await account_update(user_id, { custom_avatar_url: __avatar_url })

  const res = NextResponse.json(models.ok_response({ avatar_url: __avatar_url }), { status: 200 })
  await __remint_avatar_session(req, res, __avatar_url)
  return res

}

/**
 * @description DELETE /api/v3/me/avatar — remove the custom avatar and revert to the Discord avatar (or
 *   the deterministic default template). clears the column, best-effort deletes the R2 object, and
 *   re-mints the session with the resolved fallback url. cookie session ONLY (see POST).
 * @param {NextRequest} req
 * @returns {NextResponse} 200 | 401 | 429
 */
export async function handle_me_delete_avatar(req: NextRequest): Promise<NextResponse> {

  const user_id = await verify_cookie(req)
  if (!user_id) {
    return NextResponse.json(models.err_response('Unauthorized', 'UNAUTHORIZED'), { status: 401 })
  }

  const rl = rate_limit.check_rate_limit(rate_limit.rl_key_credential('set_avatar', user_id), 60_000, 12)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Too many changes — try again shortly', 'RATE_LIMIT'), { status: 429 })
  }

  await account_update(user_id, { custom_avatar_url: null })
  // - best-effort: a left-behind object is harmless (overwritten on the next upload) and never served - \\
  // - once custom_avatar_url is null.                                                                  - \\
  await delete_avatar(user_id).catch(() => {})

  // - resolved fallback (discord avatar or default template) so the client repaints immediately. - \\
  const account      = await account_by_id(user_id).catch(() => null)
  const __avatar_url = resolve_avatar_url({
    account_id       : user_id,
    avatar           : account?.avatar ?? null,
    discord_id       : account?.discord_id ?? null,
    custom_avatar_url: null,
  })

  const res = NextResponse.json(models.ok_response({ avatar_url: __avatar_url }), { status: 200 })
  await __remint_avatar_session(req, res, __avatar_url)
  return res

}
