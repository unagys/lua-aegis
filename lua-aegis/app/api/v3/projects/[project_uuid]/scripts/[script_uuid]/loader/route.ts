import { NextRequest }              from 'next/server'
import { handle_download_loader,
         handle_download_loader_personalized } from '@/controller/v3/projects/v3.script_loader.controller'

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; script_uuid: string }> },
) {
  return handle_download_loader(req, await ctx.params)
}

/**
 * @description Download a personalized loader without placing its key in the request URL.
 * @param {NextRequest} req - Authenticated request.
 * @param {{ params: Promise<{ project_uuid: string; script_uuid: string }> }} ctx - Route context.
 * @returns {Promise<Response>} Loader attachment response.
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ project_uuid: string; script_uuid: string }> },
) {
  return handle_download_loader_personalized(req, await ctx.params)
}
