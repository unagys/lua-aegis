import { NextRequest, NextResponse }        from 'next/server'
import * as rate_limit                      from '@core/security/rateLimit'
import * as models                          from '@/models'
import * as env                             from '@/lib/env'
import { require_account_scope_permission } from '@core/security/workspace_access'
import { workspace_error_response }         from '@/controller/v3/workspaces/v3.workspace_helpers'
import { store_config_upsert }              from '@core/database/dal/store'
import { upload_store_banner,
         delete_store_banner }              from '@core/storage/r2'

// - storefront banner upload — the painting behind the seller's lockup. own controller for the same     - \\
// - reasons as the hub logo: multipart rather than JSON, and the R2 write deserves its own rate brake.   - \\

// - 2 MB ceiling. a banner is a wide backdrop rather than a square avatar, so it needs more room than    - \\
// - the 512 KB logo cap — the client downscales before sending, and this bounds what still gets through. - \\
const __max_banner_bytes      = 2 * 1024 * 1024
const __accepted_banner_mimes = new Set(['image/webp', 'image/png', 'image/jpeg'])

/**
 * @description sniff an image's real type from its leading bytes. the multipart Content-Type is
 *   attacker-controlled, so only known raster signatures are accepted — this is what stops an SVG
 *   (script-bearing), an html polyglot, or a renamed binary being stored and served as a banner.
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
 * @description POST /api/v3/store/manage/banner — upload the storefront banner. multipart `file` part,
 *   validated by magic bytes + size, written to R2 under store-banners/{account_id}, with the ?v= stamped
 *   serve url persisted on store_config. cookie + CSRF + account scope (owner only).
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>} 200 | 400 | 401 | 413 | 415 | 422 | 429 | 502
 */
export async function handle_store_banner_upload(req: NextRequest): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = (await require_account_scope_permission(req, 'projects_manage')).owner_id }
  catch (error) { return workspace_error_response(error) }

  // - per-account brake — each write hits R2, so cap churn independent of source IP. - \\
  const rl = rate_limit.check_rate_limit(rate_limit.rl_key_credential('store_banner', owner_id), 60_000, 12)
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
  if (file.size > __max_banner_bytes) {
    return NextResponse.json(models.err_response('Image is too large (max 2 MB)', 'TOO_LARGE'), { status: 413 })
  }

  const buf = Buffer.from(await file.arrayBuffer())
  // - re-check post-read (a declared size can lie) before touching storage. - \\
  if (buf.length === 0 || buf.length > __max_banner_bytes) {
    return NextResponse.json(models.err_response('Image is too large (max 2 MB)', 'TOO_LARGE'), { status: 413 })
  }
  const mime = __sniff_image_mime(buf)
  if (!mime || !__accepted_banner_mimes.has(mime)) {
    return NextResponse.json(models.err_response('Unsupported image — use PNG, JPEG or WebP', 'UNSUPPORTED_TYPE'), { status: 415 })
  }

  // - deterministic per-account key overwrites any previous banner (no orphan objects). - \\
  try {
    await upload_store_banner(owner_id, buf, mime)
  } catch (err) {
    console.error('[ - STORE BANNER - ] upload failed:', err)
    return NextResponse.json(models.err_response('Could not save your banner — try again', 'STORAGE_ERROR'), { status: 502 })
  }

  // - ?v stamp busts the cdn edge cache on every change (the object is served immutable). - \\
  const banner_url = `${env.env.r2_public_url}/store-banners/${owner_id}?v=${Date.now()}`
  await store_config_upsert(owner_id, { brand_banner_url: banner_url })

  return NextResponse.json(models.ok_response({ banner_url }), { status: 200 })

}

/**
 * @description DELETE /api/v3/store/manage/banner — drop the custom banner and fall back to the default
 *   painting. clears the column, then best-effort deletes the R2 object.
 * @param {NextRequest} req
 * @returns {Promise<NextResponse>} 200 | 401 | 429
 */
export async function handle_store_banner_delete(req: NextRequest): Promise<NextResponse> {

  let owner_id: string
  try { owner_id = (await require_account_scope_permission(req, 'projects_manage')).owner_id }
  catch (error) { return workspace_error_response(error) }

  const rl = rate_limit.check_rate_limit(rate_limit.rl_key_credential('store_banner', owner_id), 60_000, 12)
  if (!rl.allowed) {
    return NextResponse.json(models.err_response('Too many changes — try again shortly', 'RATE_LIMIT'), { status: 429 })
  }

  await store_config_upsert(owner_id, { brand_banner_url: null })
  // - best-effort: a left-behind object is harmless (overwritten on the next upload) and never served - \\
  // - once brand_banner_url is null.                                                                   - \\
  await delete_store_banner(owner_id).catch(() => {})

  return NextResponse.json(models.ok_response({ banner_url: null }), { status: 200 })

}
