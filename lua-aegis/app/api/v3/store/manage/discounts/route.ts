import { NextRequest }                  from 'next/server'
import { handle_store_discounts_list,
         handle_store_discount_create } from '@/controller/v3/store/v3.store_manage.controller'

export async function GET(req: NextRequest) {
  return handle_store_discounts_list(req)
}

export async function POST(req: NextRequest) {
  return handle_store_discount_create(req)
}
