import { NextRequest }                 from 'next/server'
import { handle_store_banner_upload,
         handle_store_banner_delete }  from '@/controller/v3/store/v3.store_banner.controller'

export async function POST(req: NextRequest) {
  return handle_store_banner_upload(req)
}

export async function DELETE(req: NextRequest) {
  return handle_store_banner_delete(req)
}
