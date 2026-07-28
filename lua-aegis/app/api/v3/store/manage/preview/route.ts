import { NextRequest }                     from 'next/server'
import { handle_store_preview_post,
         handle_store_preview_delete }     from '@/controller/v3/store/v3.store_manage.controller'

export async function POST(req: NextRequest) {
  return handle_store_preview_post(req)
}

export async function DELETE(req: NextRequest) {
  return handle_store_preview_delete(req)
}
