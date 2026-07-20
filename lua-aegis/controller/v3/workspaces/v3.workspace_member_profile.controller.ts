import { NextRequest, NextResponse }             from 'next/server'
import * as models                               from '@/models'
import * as accounts                             from '@core/database/dal/accounts'
import * as workspaces                           from '@core/database/dal/workspaces'
import * as rate_limit                           from '@core/security/rateLimit'
import { require_workspace_owner }               from '@core/security/workspace_access'
import { workspace_error_response }              from '@/controller/v3/workspaces/v3.workspace_helpers'
import { workspace_activity_list }               from '@core/database/dal/workspace_activity'
import { resolve_avatar_url }                    from '@/lib/account_avatar'
import { upload_membership_avatar,
         delete_membership_avatar }              from '@core/storage/r2'
import * as env                                  from '@/lib/env'

// - owner-only member profile administration: workspace-local nickname + avatar override, plus the      - \\
// - member's activity feed. every handler resolves the owner context first (require_workspace_owner),     - \\
// - then confirms the membership belongs to THAT owner before touching anything — so one owner can never  - \\
// - edit a member row in a workspace they don't own.                                                       - \\

const __max_avatar_bytes      = 512 * 1024
const __accepted_avatar_mimes = new Set(['image/webp', 'image/png', 'image/jpeg'])
const __max_display_name      = 40

/**
 * @description sniff an image's real type from its leading bytes (never the attacker-controlled mime).
 * @param {Buffer} buf
 * @returns {string | null}
 */
function __sniff_image_mime(buf: Buffer): string | null {

  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (buf.length >= 8  && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf.length >= 3  && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  return null

}

/**
 * @description PATCH /api/v3/workspaces/members/:id/profile — set (or clear) the member's workspace
 *   nickname. empty / blank display_name clears the override back to the member's account name.
 * @param {NextRequest} req
 * @param {{ membership_id: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_workspace_member_profile_update(

  req   : NextRequest,
  params: { membership_id: string },

): Promise<NextResponse> {

  try {
    const context    = await require_workspace_owner(req)
    const membership  = await workspaces.workspace_membership_by_id(context.owner_id, params.membership_id)
    if (!membership) return NextResponse.json(models.err_response('Member not found', 'NOT_FOUND'), { status: 404 })

    const body       = await req.json().catch(() => null) as Record<string, unknown> | null
    if (!body || !('display_name' in body)) {
      return NextResponse.json(models.err_response('display_name is required', 'VALIDATION'), { status: 400 })
    }
    const raw        = typeof body.display_name === 'string' ? body.display_name.trim() : ''
    if (raw.length > __max_display_name) {
      return NextResponse.json(models.err_response(`Name must be ${__max_display_name} characters or fewer`, 'VALIDATION'), { status: 400 })
    }

    await workspaces.workspace_membership_set_profile({
      owner_id     : context.owner_id,
      membership_id: params.membership_id,
      display_name : raw.length === 0 ? null : raw,
    })
    return NextResponse.json(models.msg_response('Member name updated'))
  } catch (error) {
    return workspace_error_response(error)
  }

}

/**
 * @description POST /api/v3/workspaces/members/:id/avatar — set the member's workspace override avatar.
 *   multipart `file`, validated by magic bytes + size, stored under a membership-keyed R2 object.
 * @param {NextRequest} req
 * @param {{ membership_id: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_workspace_member_avatar_set(

  req   : NextRequest,
  params: { membership_id: string },

): Promise<NextResponse> {

  try {
    const context    = await require_workspace_owner(req)
    const membership  = await workspaces.workspace_membership_by_id(context.owner_id, params.membership_id)
    if (!membership) return NextResponse.json(models.err_response('Member not found', 'NOT_FOUND'), { status: 404 })

    const rl = rate_limit.check_rate_limit(`workspace:member_avatar:${params.membership_id}`, 60_000, 12)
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
    if (buf.length === 0 || buf.length > __max_avatar_bytes) {
      return NextResponse.json(models.err_response('Image is too large (max 512 KB)', 'TOO_LARGE'), { status: 413 })
    }
    const mime = __sniff_image_mime(buf)
    if (!mime || !__accepted_avatar_mimes.has(mime)) {
      return NextResponse.json(models.err_response('Unsupported image — use PNG, JPEG or WebP', 'UNSUPPORTED_TYPE'), { status: 415 })
    }

    try {
      await upload_membership_avatar(params.membership_id, buf, mime)
    } catch (err) {
      console.error('[ - MEMBER AVATAR - ] upload failed:', err)
      return NextResponse.json(models.err_response('Could not save the avatar — try again', 'STORAGE_ERROR'), { status: 502 })
    }

    const __avatar_url = `${env.env.r2_public_url}/avatars/membership/${params.membership_id}?v=${Date.now()}`
    await workspaces.workspace_membership_set_profile({
      owner_id         : context.owner_id,
      membership_id    : params.membership_id,
      custom_avatar_url: __avatar_url,
    })
    return NextResponse.json(models.ok_response({ avatar_url: __avatar_url }))
  } catch (error) {
    return workspace_error_response(error)
  }

}

/**
 * @description DELETE /api/v3/workspaces/members/:id/avatar — clear the override, reverting to the
 *   member's own resolved account avatar. best-effort deletes the stored object.
 * @param {NextRequest} req
 * @param {{ membership_id: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_workspace_member_avatar_delete(

  req   : NextRequest,
  params: { membership_id: string },

): Promise<NextResponse> {

  try {
    const context    = await require_workspace_owner(req)
    const membership  = await workspaces.workspace_membership_by_id(context.owner_id, params.membership_id)
    if (!membership) return NextResponse.json(models.err_response('Member not found', 'NOT_FOUND'), { status: 404 })

    await workspaces.workspace_membership_set_profile({
      owner_id         : context.owner_id,
      membership_id    : params.membership_id,
      custom_avatar_url: null,
    })
    await delete_membership_avatar(params.membership_id).catch(() => {})

    // - resolved fallback: the member's own account avatar (custom → discord → default template). - \\
    const member       = await accounts.account_by_id(membership.member_id).catch(() => null)
    const __avatar_url = resolve_avatar_url({
      account_id       : membership.member_id,
      avatar           : member?.avatar ?? null,
      discord_id       : member?.discord_id ?? null,
      custom_avatar_url: member?.custom_avatar_url ?? null,
    })
    return NextResponse.json(models.ok_response({ avatar_url: __avatar_url }))
  } catch (error) {
    return workspace_error_response(error)
  }

}

/**
 * @description GET /api/v3/workspaces/members/:id/activity — recent dashboard actions by this member.
 * @param {NextRequest} req
 * @param {{ membership_id: string }} params
 * @returns {Promise<NextResponse>}
 */
export async function handle_workspace_member_activity(

  req   : NextRequest,
  params: { membership_id: string },

): Promise<NextResponse> {

  try {
    const context    = await require_workspace_owner(req)
    const membership  = await workspaces.workspace_membership_by_id(context.owner_id, params.membership_id)
    if (!membership) return NextResponse.json(models.err_response('Member not found', 'NOT_FOUND'), { status: 404 })

    const events = await workspace_activity_list(context.owner_id, membership.member_id, 50)
    return NextResponse.json(models.ok_response({ events }))
  } catch (error) {
    return workspace_error_response(error)
  }

}
