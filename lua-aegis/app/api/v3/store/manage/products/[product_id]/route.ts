import { NextRequest }                 from 'next/server'
import { handle_store_product_patch,
         handle_store_product_delete } from '@/controller/v3/store/v3.store_manage.controller'

export async function PATCH(
  req    : NextRequest,
  context: { params: Promise<{ product_id: string }> },
) {
  return handle_store_product_patch(req, await context.params)
}

export async function DELETE(
  req    : NextRequest,
  context: { params: Promise<{ product_id: string }> },
) {
  return handle_store_product_delete(req, await context.params)
}
