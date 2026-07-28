import { NextRequest }               from 'next/server'
import { handle_store_logo_upload,
         handle_store_logo_delete }  from '@/controller/v3/store/v3.store_logo.controller'

export async function POST(req: NextRequest) {
  return handle_store_logo_upload(req)
}

export async function DELETE(req: NextRequest) {
  return handle_store_logo_delete(req)
}
