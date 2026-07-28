// - temp E2E: prove the atomic checkout reservation kills the concurrent credit/discount double-spend. - \\
// - run: BOT_API_KEY_SECRET=x npx tsx --env-file=.env.local scripts/__referral_reserve_selftest.ts       - \\

import { get_supabase }        from '@core/database/supabase'
import { referral_reserve_checkout,
         referral_release_checkout,
         referral_add_credit }  from '@core/database/dal/referrals'
import { compute_checkout_amount } from '@/lib/billing/referral_pricing'
import { __referral_max_credit_ratio,
         __referral_min_charge_usd } from '@/lib/referral/config'

let pass = 0
let fail = 0
function check(name: string, cond: boolean): void {
  if (cond) { pass += 1; console.log(`  ok   ${name}`) }
  else      { fail += 1; console.log(`  FAIL ${name}`) }
}

async function main(): Promise<void> {

  console.log('[ - REF E2E - ] boot')
  const sb = get_supabase()

  // - throwaway account seeded with $10 credit + a 15% one-time discount. - \\
  const { data: acct, error } = await sb.from('accounts')
    .insert({ username: '__selftest_referral__', plan: 'free', referral_credit_cents: 1000, first_purchase_discount_pct: 15 })
    .select('id').single()
  if (error || !acct) { console.log('seed failed:', error?.message); process.exit(1) }
  const id = acct.id as string

  try {
    const base_usd = 18   // - Max plan list price - \\

    // - what a single order WANTS to apply (server pricing). - \\
    const want = compute_checkout_amount({
      base_usd, discount_pct: 15, credit_cents: 1000,
      max_credit_ratio: __referral_max_credit_ratio, min_charge_usd: __referral_min_charge_usd,
    })
    check('single order wants some credit', want.credit_applied_cents > 0)

    // !!! THE ATTACK: fire 5 checkout reservations concurrently !!! \\
    const results = await Promise.all(
      Array.from({ length: 5 }, () => referral_reserve_checkout(id, want.credit_applied_cents)),
    )
    const total_reserved = results.reduce((s, r) => s + (r?.credit_reserved ?? 0), 0)
    const disc_claims     = results.filter(r => (r?.discount_pct ?? 0) > 0).length

    // - the sum of all concurrently-reserved credit can NEVER exceed the $10 balance. - \\
    check('total reserved credit <= balance (no double-spend)', total_reserved <= 1000)
    check('total reserved == balance (fully claimed, none lost)', total_reserved === 1000)
    // - the one-time discount is granted to EXACTLY ONE order. - \\
    check('discount claimed exactly once', disc_claims === 1)

    const { data: after } = await sb.from('accounts')
      .select('referral_credit_cents, first_purchase_discount_pct').eq('id', id).single()
    check('DB balance drained to 0', (after?.referral_credit_cents ?? -1) === 0)
    check('DB discount cleared to 0', (after?.first_purchase_discount_pct ?? -1) === 0)

    // !!! release restores a reservation (abandoned order). !!! \\
    const winner = results.find(r => (r?.discount_pct ?? 0) > 0)!
    await referral_release_checkout(id, winner.credit_reserved, winner.discount_pct)
    const { data: rel } = await sb.from('accounts')
      .select('referral_credit_cents, first_purchase_discount_pct').eq('id', id).single()
    check('release restores that order\'s credit', (rel?.referral_credit_cents ?? 0) === winner.credit_reserved)
    check('release restores the discount',         (rel?.first_purchase_discount_pct ?? 0) === 15)

    // !!! refund add_credit only ever ADDS (never negative). !!! \\
    await referral_add_credit(id, 250)
    const { data: ref } = await sb.from('accounts').select('referral_credit_cents').eq('id', id).single()
    check('refund add_credit stacks', (ref?.referral_credit_cents ?? 0) === winner.credit_reserved + 250)

    // !!! reserve on a zero-balance account with no discount → nothing reserved. !!! \\
    await sb.from('accounts').update({ referral_credit_cents: 0, first_purchase_discount_pct: 0 }).eq('id', id)
    const empty = await referral_reserve_checkout(id, 500)
    check('empty account → reserve 0 / discount 0', !!empty && empty.credit_reserved === 0 && empty.discount_pct === 0)

    const gone = await referral_reserve_checkout('00000000-0000-0000-0000-000000000000', 100)
    check('missing account → null', gone === null)

  } finally {
    await sb.from('accounts').delete().eq('id', id)
    console.log('[ - REF E2E - ] cleanup done')
  }

  console.log(`[ - REF E2E - ] done: ${pass} passed, ${fail} failed`)
  process.exit(fail > 0 ? 1 : 0)

}

main().catch(e => { console.log('[ - REF E2E - ] crashed:', (e as Error).message); process.exit(1) })
