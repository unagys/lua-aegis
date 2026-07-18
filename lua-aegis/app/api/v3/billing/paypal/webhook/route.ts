import { NextRequest }                        from 'next/server'
import { handle_billing_paypal_webhook }     from '@/controller/v3/billing/v3.billing_paypal_webhook.controller'

export async function POST(req: NextRequest) {
  return handle_billing_paypal_webhook(req)
}
