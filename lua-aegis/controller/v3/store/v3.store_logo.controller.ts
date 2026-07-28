import { NextRequest, NextResponse }        from 'next/server'
import * as rate_limit                      from '@core/security/rateLimit'
import * as models                          from '@/models'
import * as env                             from '@/lib/env'
import { require_account_scope_permission } from '@core/security/workspace_access'
import { workspace_error_response }         from '@/controller/v3/workspaces/v3.workspace_helpers'
import { store_config_upsert }              from '@core/database/dal/store'
import { upload_store_logo,
         delete_store_logo }                from '@core/storage/r2'

// - storefront hub logo upload. kept in its OWN controller (not store_manage) because it speaks multipart - \\
// - rather than JSON, and because the R2 write deserves its own rate brake.                                - \\

// - 512 KB ceiling, same as account avatars: generous for a png/jpeg while HARD-bounding what any client  - \\
// - can park in the bucket.                                                                                - \\
const __max_logo_bytes      = 512 * 1024
const __accepted_logo_mimes = new Set(['image/webp', 'image/png', 'image/jpeg'])

/**
 * @description sniff an image's real type from its leading bytes. the multipart Content-Type is
 *   attacker-controlled, so only known raster signatures are accepted — this is what stops an SVG
 *   (script-bearing), an html polyglot, or a renamed binary being stored and served as a hub logo.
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
 * @description POST /api/v3/store/manage/logo — upload the storefront hub logo. multipart `file` part,
 *   validated by magic bytes + size, written to R2 under store-logos/{account_id}, with the ?v= stamped
 *   serve url persisted on store_config. cookie + CSRF + account scope (owner only).
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>} 200 | 400 | 401 | 413 | 415 | 422 | 429 | 502
 */
export async function handle_store_logo_upload(req: NextRequest): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = (await require_account_scope_permission(req, 'projects_manage')).owner_id }
  catch (error) { return workspace_error_response(error) }

  // - per-account brake — each write hits R2, so cap churn independent of source IP. - \\
  const rl = rate_limit.check_rate_limit(rate_limit.rl_key_credential('store_logo', owner_id), 60_000, 12)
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
  if (file.size > __max_logo_bytes) {
    return NextResponse.json(models.err_response('Image is too large (max 512 KB)', 'TOO_LARGE'), { status: 413 })
  }

  const buf = Buffer.from(await file.arrayBuffer())
  // - re-check post-read (a declared size can lie) before touching storage. - \\
  if (buf.length === 0 || buf.length > __max_logo_bytes) {
    return NextResponse.json(models.err_response('Image is too large (max 512 KB)', 'TOO_LARGE'), { status: 413 })
  }
  const mime = __sniff_image_mime(buf)
  if (!mime || !__accepted_logo_mimes.has(mime)) {
    return NextResponse.json(models.err_response('Unsupported image — use PNG, JPEG or WebP', 'UNSUPPORTED_TYPE'), { status: 415 })
  }

  // - deterministic per-account key overwrites any previous logo (no orphan objects). - \\
  try {
    await upload_store_logo(owner_id, buf, mime)
  } catch (err) {
    console.error('[ - STORE LOGO - ] upload failed:', err)
    return NextResponse.json(models.err_response('Could not save your logo — try again', 'STORAGE_ERROR'), { status: 502 })
  }

  // - ?v stamp busts the cdn edge cache on every change (the object is served immutable). - \\
  const logo_url = `${env.env.r2_public_url}/store-logos/${owner_id}?v=${Date.now()}`
  await store_config_upsert(owner_id, { brand_logo_url: logo_url })

  return NextResponse.json(models.ok_response({ logo_url }), { status: 200 })

}

/**
 * @description DELETE /api/v3/store/manage/logo — drop the hub logo and fall back to the plain painting.
 *   clears the column, then best-effort deletes the R2 object.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>} 200 | 401 | 429
 */
export async function handle_store_logo_delete(req: NextRequest): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = (await require_account_scope_permission(req, 'projects_manage')).owner_id }
  catch (error) { return workspace_error_response(error) }

  const rl = rate_limit.check_rate_limit(rate_limit.rl_key_credential('store_logo', owner_id), 60_000, 12)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Too many changes — try again shortly', 'RATE_LIMIT'), { status: 429 })
  }

  await store_config_upsert(owner_id, { brand_logo_url: null })
  // - best-effort: a left-behind object is harmless (overwritten on the next upload) and never served - \\
  // - once brand_logo_url is null.                                                                     - \\
  await delete_store_logo(owner_id).catch(() => {})

  return NextResponse.json(models.ok_response({ logo_url: null }), { status: 200 })

}
