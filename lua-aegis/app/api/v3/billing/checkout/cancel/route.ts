import { NextRequest } from 'next/server'
import { handle_billing_checkout_cancel } from '@/controller/v3/billing/v3.billing_checkout_cancel.controller'

/**
 * @description reconcile a session-owned cancelled PayPal checkout.
 * @param {NextRequest} req
 * @returns {ReturnType<typeof handle_billing_checkout_cancel>}
 */
export async function POST(req: NextRequest) {

  return handle_billing_checkout_cancel(req)

}
