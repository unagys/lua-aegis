import { NextRequest }                        from 'next/server'
import { handle_billing_checkout_create }    from '@/controller/v3/billing/v3.billing_checkout_create.controller'

export async function POST(req: NextRequest) {
  return handle_billing_checkout_create(req)
}
