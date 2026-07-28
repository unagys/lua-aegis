// - read-only probe: confirms which migration objects actually exist in the live db. - \\

import { get_supabase } from '@core/database/supabase'

type probe = { migration: string, kind: string, target: string }

const __probes: probe[] = [
  { migration: '119_key_freezing',        kind: 'column', target: 'users.frozen_remaining_s' },
  { migration: '120_referrals',           kind: 'table',  target: 'referrals' },
  { migration: '121_store',               kind: 'table',  target: 'store_config' },
  { migration: '121_store',               kind: 'table',  target: 'store_products' },
  { migration: '121_store',               kind: 'table',  target: 'payments' },
  { migration: '122_store_legal',         kind: 'column', target: 'store_config.tos_text' },
  { migration: '123_store_branding',      kind: 'column', target: 'store_config.brand_name' },
  { migration: '125_invite_rewards',      kind: 'table',  target: 'invite_reward_configs' },
  { migration: '125_invite_rewards',      kind: 'table',  target: 'invite_attributions' },
  { migration: '126_invite_economy',      kind: 'table',  target: 'invite_wallets' },
  { migration: '126_invite_economy',      kind: 'table',  target: 'invite_wallet_ledger' },
  { migration: '126_invite_economy',      kind: 'table',  target: 'invite_payouts' },
  { migration: '127_loader_debug_daily',  kind: 'table',  target: 'loader_debug_daily' },
  { migration: '128_store_products_project', kind: 'column', target: 'store_products.project_id' },
  { migration: '129_store_test_mode',     kind: 'column', target: 'store_config.preview_token' },
  { migration: '129_store_test_mode',     kind: 'column', target: 'store_orders.is_test' },
]

async function main(): Promise<void> {

  const sb  = get_supabase()
  const out: string[] = []

  for (const p of __probes) {
    const [tbl, col] = p.target.split('.')
    const sel        = col ? col : 'count'
    const { error }  = col
      ? await sb.from(tbl).select(col).limit(1)
      : await sb.from(tbl).select('*', { count: 'exact', head: true })
    const ok = !error
    out.push([p.migration, p.kind, p.target, ok ? 'present' : 'missing', error?.message ?? ''].join('|'))
    console.log(out[out.length - 1])
    void sel
  }

  process.exit(0)
}

main().catch((e) => {
  console.log('ERROR:', JSON.stringify(e, Object.getOwnPropertyNames(e)))
  process.exit(1)
})
