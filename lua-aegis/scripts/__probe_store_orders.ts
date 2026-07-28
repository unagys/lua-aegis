import { get_supabase } from '@core/database/supabase'

// - read-only probe: latest storefront orders for the demo account. - \\

const __account_id = process.argv[2] || 'b4e3d831-0677-435a-ba5d-d9ccbe386488'

async function main(): Promise<void> {

  const { data, error } = await get_supabase()
    .from('store_orders')
    .select('*')
    .eq('account_id', __account_id)
    .order('created_at', { ascending: false })
    .limit(5)

  if (error) { console.error('[ - ORDERS - ] error', error.message); process.exit(1) }

  for (const row of data ?? []) {
    console.log(JSON.stringify(row))
  }

  process.exit(0)

}

main().catch(err => { console.error('[ - ORDERS - ] failed', err); process.exit(1) })
