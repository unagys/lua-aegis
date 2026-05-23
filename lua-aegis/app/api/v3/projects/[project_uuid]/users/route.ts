import { NextRequest }                           from 'next/server'
import { handle_users_post,
         handle_users_patch,
         handle_users_delete,
         handle_users_get_list }                 from '@/controller/v3/projects/v3.users_unified.controller'
import { handle_projects_users }                 from '@/controller/v3/projects/v3.projects_users.controller'

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_users_post(req, await ctx.params)
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_users_patch(req, await ctx.params)
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  return handle_users_delete(req, await ctx.params)
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string }> },
) {
  // - dispatch: Bearer auth → bot-facing list (handle_users_get_list); cookie auth → dashboard    - \\
  // - enriched view (handle_projects_users with forced project scope from path param).             - \\
  const __auth = req.headers.get('authorization') ?? ''
  if (__auth.toLowerCase().startsWith('bearer ')) {
    return handle_users_get_list(req, await ctx.params)
  }
  // - inject project UUID from path into query so handle_projects_users scopes correctly - \\
  const { project_uuid } = await ctx.params
  const __url = new URL(req.url)
  __url.searchParams.set('project', project_uuid)
  const __patched = new NextRequest(__url, req)
  return handle_projects_users(__patched)
}
