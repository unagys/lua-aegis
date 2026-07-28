import { NextRequest }                  from 'next/server'
import { handle_store_discount_patch,
         handle_store_discount_delete } from '@/controller/v3/store/v3.store_manage.controller'

export async function PATCH(
  req    : NextRequest,
  context: { params: Promise<{ discount_id: string }> },
) {
  return handle_store_discount_patch(req, await context.params)
}

export async function DELETE(
  req    : NextRequest,
  context: { params: Promise<{ discount_id: string }> },
) {
  return handle_store_discount_delete(req, await context.params)
}
