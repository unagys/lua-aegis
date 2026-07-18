import { NextRequest }                        from 'next/server'
import { handle_billing_checkout_capture }   from '@/controller/v3/billing/v3.billing_checkout_capture.controller'

export async function POST(req: NextRequest) {
  return handle_billing_checkout_capture(req)
}
