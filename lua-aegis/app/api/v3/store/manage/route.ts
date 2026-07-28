import { NextRequest }              from 'next/server'
import { handle_store_manage_get,
         handle_store_config_patch } from '@/controller/v3/store/v3.store_manage.controller'

export async function GET(req: NextRequest) {
  return handle_store_manage_get(req)
}

export async function PATCH(req: NextRequest) {
  return handle_store_config_patch(req)
}
