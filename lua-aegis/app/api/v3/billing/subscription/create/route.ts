import { NextRequest }                          from 'next/server'
import { handle_billing_subscription_create }  from '@/controller/v3/billing/v3.billing_subscription_create.controller'

export async function POST(req: NextRequest) {
  return handle_billing_subscription_create(req)
}
