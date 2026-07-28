// - connect the storefront stripe gateway to a real sandbox key for release verification. run:      - \\
// -   stripe_sandbox_key=sk_test_... stripe_sandbox_whsec=whsec_... \                               - \\
// -   npx tsx --env-file=.env.local scripts/__stripe_sandbox_connect.ts [account_id]                - \\
// - the key is read from the environment and never written to a tracked file.                      - \\

import { encrypt_secret }        from '@core/crypto/secret_cipher'
import { store_gateway_upsert,
         store_products_by_account,
         store_product_create }  from '@core/database/dal/store'

const __account_id = process.argv[2] || 'b4e3d831-0677-435a-ba5d-d9ccbe386488'
const __usd_label  = 'Release Verification 7 Days'

/**
 * @description write a real stripe sandbox credential pair onto the account's stripe gateway row and
 *   guarantee a usd-priced product exists, because the seeded demo catalogue is idr only.
 * @returns {Promise<void>}
 */
async function main(): Promise<void> {

  const secret_key     = process.env.stripe_sandbox_key   ?? ''
  const webhook_secret = process.env.stripe_sandbox_whsec ?? ''

  if (!secret_key.startsWith('sk_test_')) { console.log('[ - STRIPE - ] refusing: stripe_sandbox_key must be a sk_test_ key'); process.exit(1) }
  if (!webhook_secret.startsWith('whsec_')) { console.log('[ - STRIPE - ] refusing: stripe_sandbox_whsec must be a whsec_ secret'); process.exit(1) }

  await store_gateway_upsert(__account_id, 'stripe', {
    credentials : encrypt_secret(JSON.stringify({ secret_key, webhook_secret })),
    mode        : 'sandbox',
    enabled     : true,
  })
  console.log('[ - STRIPE - ] gateway connected  key_len =', secret_key.length, ' whsec_len =', webhook_secret.length)

  const products = await store_products_by_account(__account_id)
  for (const p of products) console.log(`[ - STRIPE - ] product ${p.id} ${p.label} ${p.amount_cents} ${p.currency} active=${p.active}`)

  const usd = products.find(p => p.currency === 'USD' && p.label === __usd_label)
  if (usd) { console.log('[ - STRIPE - ] usd product already present', usd.id); process.exit(0) }

  const seed = products[0]
  if (!seed) { console.log('[ - STRIPE - ] no product to copy a project id from'); process.exit(1) }

  const created = await store_product_create({
    account_id    : __account_id,
    project_id    : seed.project_id,
    script_id     : null,
    label         : __usd_label,
    duration_days : 7,
    amount_cents  : 500,
    currency      : 'USD',
    active        : true,
    sort_order    : 90,
  })
  console.log('[ - STRIPE - ] usd product created', JSON.stringify(created))

  process.exit(0)

}

main().catch(e => { console.log('ERROR:', JSON.stringify(e, Object.getOwnPropertyNames(e))); process.exit(1) })
