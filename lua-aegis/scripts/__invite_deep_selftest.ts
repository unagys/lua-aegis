// - temp E2E: prove the invite rewards economy (migration 125+126) is prod-ready end to end.        - \\
// - run: BOT_API_KEY_SECRET=x npx tsx --env-file=.env.local scripts/__invite_deep_selftest.ts       - \\

import { get_supabase } from '@core/database/supabase'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: string): void {
  if (cond) { pass += 1; console.log(`  ok   ${name}`) }
  else      { fail += 1; console.log(`  FAIL ${name}${extra ? ` -- ${extra}` : ''}`) }
}

const __inviter  = '900000000000000001'
const __inviter2 = '900000000000000002'

async function main(): Promise<void> {

  console.log('[ - INVITE E2E - ] boot')
  const sb = get_supabase()

  // - throwaway owner account + project. - \\
  const { data: acct, error: e_acct } = await sb.from('accounts')
    .insert({ username: '__selftest_invite__', plan: 'free' })
    .select('id').single()
  if (e_acct || !acct) { console.log('seed account failed:', e_acct?.message); process.exit(1) }
  const acct_id = acct.id as string

  const { data: proj, error: e_proj } = await sb.from('projects')
    .insert({ owner_id: acct_id, name: '__selftest_invite_project__' })
    .select('id').single()
  if (e_proj || !proj) {
    console.log('seed project failed:', e_proj?.message)
    await sb.from('accounts').delete().eq('id', acct_id)
    process.exit(1)
  }
  const pid = proj.id as string

  try {

    // - config starts in LEGACY whitelist_days mode to prove 125 behaviour is intact. - \\
    const { error: e_cfg } = await sb.from('invite_reward_configs').insert({
      project_id: pid, enabled: true, slug: '__selftest-inv', slug_token: '__selftest-tok',
      qualify_mode: 'redeem', reward_type: 'whitelist_days', reward_amount: 3,
      milestones: [{ count: 3, bonus: 5 }], per_inviter_cap: 50, min_invitee_account_age_days: 7,
    })
    check('seed config (legacy whitelist_days)', !e_cfg, e_cfg?.message)

    // - inviter holds a whitelist key expiring in 1 day (unix seconds). - \\
    const now_s = Math.floor(Date.now() / 1000)
    const { data: inv_user, error: e_user } = await sb.from('users')
      .insert({ project_id: pid, discord_id: __inviter, discord_username: '__selftest_inviter__', status: 'active', key_expire: now_s + 86400 })
      .select('id').single()
    check('seed inviter user (key_expire = now+1d)', !e_user && !!inv_user, e_user?.message)

    // - invite link owned by inviter. - \\
    const { error: e_link } = await sb.from('invite_links')
      .insert({ invite_code: '__selftestcode', project_id: pid, guild_id: '111222333444555666', owner_discord_id: __inviter })
    check('seed invite link', !e_link, e_link?.message)

    // !!! ANTI-ABUSE: self-invite must be rejected by the DB itself. !!! \\
    const { error: e_self } = await sb.from('invite_attributions')
      .insert({ project_id: pid, invitee_discord_id: __inviter, inviter_discord_id: __inviter, invite_code: '__selftestcode' })
    check('self-invite rejected (check constraint 23514)', e_self?.code === '23514', `code=${e_self?.code}`)

    // - attribution helper. - \\
    async function attach(invitee: string): Promise<string | null> {

      const { data, error } = await sb.from('invite_attributions')
        .insert({ project_id: pid, invitee_discord_id: invitee, inviter_discord_id: __inviter, invite_code: '__selftestcode' })
        .select('id').single()
      return error ? null : (data?.id as string)

    }

    // !!! ANTI-ABUSE: set-once — a second attribution for the same invitee must be rejected. !!! \\
    const att1 = await attach('900000000000001001')
    check('attribution created (pending)', !!att1)
    const { error: e_dup } = await sb.from('invite_attributions')
      .insert({ project_id: pid, invitee_discord_id: '900000000000001001', inviter_discord_id: __inviter2, invite_code: '__selftestcode' })
    check('set-once: duplicate invitee rejected (23505)', e_dup?.code === '23505', `code=${e_dup?.code}`)

    // !!! LEGACY: qualify #1 extends the inviter key by reward_amount days. !!! \\
    const { data: q1 } = await sb.rpc('invite_try_qualify', { p_project_id: pid, p_invitee_discord_id: '900000000000001001' })
    check('legacy qualify #1 ok', q1?.qualified === true && q1?.reward_type === 'whitelist_days' && q1?.reward_amount === 3, JSON.stringify(q1))
    check('legacy qualify #1 applied 3 days to key', q1?.applied_days === 3, JSON.stringify(q1))
    const { data: u_after } = await sb.from('users').select('key_expire').eq('id', inv_user!.id).single()
    const exp_after = Number(u_after?.key_expire ?? 0)
    check('key_expire extended ~3 days', exp_after >= now_s + 86400 + 3 * 86400 - 60 && exp_after <= now_s + 86400 + 3 * 86400 + 120, `key_expire=${exp_after}`)

    // !!! IDEMPOTENT: double qualify on the same invitee = second call is a no-op. !!! \\
    const { data: q1b } = await sb.rpc('invite_try_qualify', { p_project_id: pid, p_invitee_discord_id: '900000000000001001' })
    check('double qualify is a no-op (qualified=false)', q1b?.qualified === false, JSON.stringify(q1b))
    const { count: led1 } = await sb.from('invite_reward_ledger').select('id', { count: 'exact', head: true }).eq('project_id', pid)
    check('exactly 1 reward ledger row after double call', led1 === 1, `count=${led1}`)

    // - switch config to ECONOMY points mode: rate 10 / milestone bonus at count 3 / budget cap 100. - \\
    const { error: e_sw } = await sb.from('invite_reward_configs').update({
      reward_type: 'points', reward_currency: 'points', rate_per_invite: 10,
      redeem_reward_type: 'whitelist_days', points_per_unit: 10, budget_cap: 100,
      milestones: [{ count: 3, bonus: 5 }],
    }).eq('project_id', pid)
    check('switch config to points economy', !e_sw, e_sw?.message)

    // !!! ECONOMY: qualify #2 earns rate=10 into the wallet. !!! \\
    await attach('900000000000001002')
    const { data: q2, error: e_q2 } = await sb.rpc('invite_try_qualify', { p_project_id: pid, p_invitee_discord_id: '900000000000001002' })
    if (e_q2) console.log('  RPC ERROR q2:', JSON.stringify(e_q2, Object.getOwnPropertyNames(e_q2)))
    check('points earn #2: rate credited', q2?.qualified === true && q2?.reward_amount === 10 && q2?.wallet_balance === 10, JSON.stringify(q2))

    // !!! ECONOMY: qualify #3 hits milestone count=3 → 10 + 5 bonus. !!! \\
    await attach('900000000000001003')
    const { data: q3 } = await sb.rpc('invite_try_qualify', { p_project_id: pid, p_invitee_discord_id: '900000000000001003' })
    check('points earn #3: milestone bonus (10+5)', q3?.qualified === true && q3?.reward_amount === 15 && q3?.wallet_balance === 25, JSON.stringify(q3))

    // !!! RACE: two concurrent qualifies for ONE invitee → exactly one earn. !!! \\
    await attach('900000000000001004')
    const [ra, rb] = await Promise.all([
      sb.rpc('invite_try_qualify', { p_project_id: pid, p_invitee_discord_id: '900000000000001004' }),
      sb.rpc('invite_try_qualify', { p_project_id: pid, p_invitee_discord_id: '900000000000001004' }),
    ])
    const wins = [ra.data, rb.data].filter(r => r?.qualified === true).length
    check('concurrent qualify race → exactly 1 winner', wins === 1, JSON.stringify([ra.data, rb.data]))
    const { count: earns } = await sb.from('invite_wallet_ledger').select('id', { count: 'exact', head: true }).eq('project_id', pid).eq('kind', 'earn')
    check('exactly 3 earn ledger rows (idempotency key held)', earns === 3, `count=${earns}`)

    const { data: w_now } = await sb.from('invite_wallets').select('balance, lifetime_earned').eq('project_id', pid).eq('owner_discord_id', __inviter).single()
    check('wallet balance 35 / lifetime 35', w_now?.balance === 35 && w_now?.lifetime_earned === 35, JSON.stringify(w_now))

    // !!! BUDGET CAP: spent=35, cap=40 → next earn of 10 would overflow → budget_exhausted, no credit. !!! \\
    await sb.from('invite_reward_configs').update({ budget_cap: 40 }).eq('project_id', pid)
    await attach('900000000000001005')
    const { data: q5 } = await sb.rpc('invite_try_qualify', { p_project_id: pid, p_invitee_discord_id: '900000000000001005' })
    check('over-cap qualify → budget_exhausted, reward 0', q5?.qualified === true && q5?.budget_exhausted === true && q5?.reward_amount === 0, JSON.stringify(q5))
    const { data: cfg_now } = await sb.from('invite_reward_configs').select('budget_spent, budget_cap').eq('project_id', pid).single()
    check('budget_spent stays 35 (never over cap)', cfg_now?.budget_spent === 35, JSON.stringify(cfg_now))
    const { data: w_cap } = await sb.from('invite_wallets').select('balance').eq('project_id', pid).eq('owner_discord_id', __inviter).single()
    check('wallet unchanged after exhausted earn', w_cap?.balance === 35, JSON.stringify(w_cap))

    // !!! REDEEM: 2 units * points_per_unit 10 = 20 debit, key extended 2 days. !!! \\
    const exp_before_redeem = exp_after
    const { data: rd } = await sb.rpc('invite_wallet_redeem', { p_project_id: pid, p_owner_discord_id: __inviter, p_units: 2 })
    check('redeem 2 units → spent 20, balance 15', rd?.ok === true && rd?.spent === 20 && rd?.balance === 15, JSON.stringify(rd))
    check('redeem applied 2 whitelist days', rd?.applied_days === 2, JSON.stringify(rd))
    const { data: u_rd } = await sb.from('users').select('key_expire').eq('id', inv_user!.id).single()
    check('key_expire extended by redeem', Number(u_rd?.key_expire ?? 0) >= exp_before_redeem + 2 * 86400 - 60, `key_expire=${u_rd?.key_expire}`)

    // !!! REDEEM guards: insufficient balance + concurrent redeem never overspends. !!! \\
    const { data: rd_ins } = await sb.rpc('invite_wallet_redeem', { p_project_id: pid, p_owner_discord_id: __inviter, p_units: 99 })
    check('redeem insufficient → rejected', rd_ins?.ok === false && rd_ins?.reason === 'insufficient', JSON.stringify(rd_ins))
    const [ca, cb] = await Promise.all([
      sb.rpc('invite_wallet_redeem', { p_project_id: pid, p_owner_discord_id: __inviter, p_units: 1 }),
      sb.rpc('invite_wallet_redeem', { p_project_id: pid, p_owner_discord_id: __inviter, p_units: 1 }),
    ])
    const rd_wins = [ca.data, cb.data].filter(r => r?.ok === true).length
    const { data: w_conc } = await sb.from('invite_wallets').select('balance').eq('project_id', pid).eq('owner_discord_id', __inviter).single()
    check('concurrent redeem → balance never negative', (w_conc?.balance ?? -1) === 15 - rd_wins * 10 && (w_conc?.balance ?? -1) >= 0, `balance=${w_conc?.balance} wins=${rd_wins}`)

    // !!! CASH: switch to cash + payout; fresh earns are NOT matured → payout rejected. !!! \\
    await sb.from('invite_reward_configs').update({
      reward_type: 'cash', reward_currency: 'cash', rate_per_invite: 500,
      budget_cap: 10000, payout_enabled: true, min_payout_threshold: 100, maturation_days: 7,
    }).eq('project_id', pid)
    await attach('900000000000001006')
    const { data: q6 } = await sb.rpc('invite_try_qualify', { p_project_id: pid, p_invitee_discord_id: '900000000000001006' })
    check('cash earn 500 credited', q6?.qualified === true && q6?.reward_amount === 500, JSON.stringify(q6))

    const { data: po_fresh } = await sb.rpc('invite_payout_request', { p_project_id: pid, p_owner_discord_id: __inviter, p_amount: 300 })
    check('payout on unmatured earn → not_matured', po_fresh?.ok === false && po_fresh?.reason === 'not_matured', JSON.stringify(po_fresh))

    // - backdate the cash earn ledger row past maturation to unlock the matured path. - \\
    const { error: e_bd } = await sb.from('invite_wallet_ledger')
      .update({ created_at: new Date(Date.now() - 8 * 86400 * 1000).toISOString() })
      .eq('project_id', pid).eq('kind', 'earn').eq('currency', 'cash')
    check('backdate cash earn (test aid)', !e_bd, e_bd?.message)

    const { data: po_low } = await sb.rpc('invite_payout_request', { p_project_id: pid, p_owner_discord_id: __inviter, p_amount: 50 })
    check('payout below threshold → rejected', po_low?.ok === false && po_low?.reason === 'below_threshold', JSON.stringify(po_low))

    const { data: po1 } = await sb.rpc('invite_payout_request', { p_project_id: pid, p_owner_discord_id: __inviter, p_amount: 300 })
    check('matured payout request ok (300 reserved)', po1?.ok === true && po1?.amount === 300, JSON.stringify(po1))

    // !!! SETTLE paid → idempotent (second settle is a no-op). !!! \\
    const { data: st1 } = await sb.rpc('invite_payout_settle', { p_payout_id: po1?.payout_id, p_status: 'paid', p_provider_ref: 'PAYPAL-TEST-1' })
    check('settle paid ok', st1?.ok === true, JSON.stringify(st1))
    const { data: st1b } = await sb.rpc('invite_payout_settle', { p_payout_id: po1?.payout_id, p_status: 'paid', p_provider_ref: 'PAYPAL-TEST-1B' })
    check('settle is idempotent (not_pending)', st1b?.ok === false && st1b?.reason === 'not_pending', JSON.stringify(st1b))

    // !!! SETTLE failed → clawback refunds the wallet. !!! \\
    const { data: w_before_fail } = await sb.from('invite_wallets').select('balance').eq('project_id', pid).eq('owner_discord_id', __inviter).single()
    const { data: po2 } = await sb.rpc('invite_payout_request', { p_project_id: pid, p_owner_discord_id: __inviter, p_amount: 100 })
    check('second payout request ok', po2?.ok === true, JSON.stringify(po2))
    const { data: st2 } = await sb.rpc('invite_payout_settle', { p_payout_id: po2?.payout_id, p_status: 'failed', p_provider_ref: null })
    check('settle failed ok', st2?.ok === true, JSON.stringify(st2))
    const { data: w_after_fail } = await sb.from('invite_wallets').select('balance').eq('project_id', pid).eq('owner_discord_id', __inviter).single()
    check('failed payout refunded via clawback', w_after_fail?.balance === w_before_fail?.balance, `before=${w_before_fail?.balance} after=${w_after_fail?.balance}`)
    const { count: cb_rows } = await sb.from('invite_wallet_ledger').select('id', { count: 'exact', head: true }).eq('project_id', pid).eq('kind', 'clawback')
    check('clawback ledger row written', cb_rows === 1, `count=${cb_rows}`)

    // !!! LEADERBOARD: inviter tops with 5 qualified + lifetime earned. !!! \\
    const { data: lb } = await sb.rpc('invite_leaderboard', { p_project_id: pid, p_limit: 10 })
    const top = Array.isArray(lb) ? lb[0] : null
    check('leaderboard: inviter on top with 6 qualified', top?.inviter_discord_id === __inviter && Number(top?.qualified_count) === 6, JSON.stringify(lb))

    // - final evidence dump for the report. - \\
    const { data: ev_led } = await sb.from('invite_wallet_ledger').select('kind, amount, currency, ref, idempotency_key').eq('project_id', pid).order('created_at')
    const { data: ev_pay } = await sb.from('invite_payouts').select('amount, status, provider_ref').eq('project_id', pid).order('created_at')
    const { data: ev_att } = await sb.from('invite_attributions').select('invitee_discord_id, status, reward_type, reward_amount').eq('project_id', pid).order('created_at')
    const { data: ev_cfg } = await sb.from('invite_reward_configs').select('reward_type, reward_currency, rate_per_invite, budget_cap, budget_spent, payout_enabled').eq('project_id', pid).single()
    const { data: ev_wal } = await sb.from('invite_wallets').select('balance, lifetime_earned, currency').eq('project_id', pid)
    console.log('[ - EVIDENCE ledger - ]',       JSON.stringify(ev_led))
    console.log('[ - EVIDENCE payouts - ]',      JSON.stringify(ev_pay))
    console.log('[ - EVIDENCE attributions - ]', JSON.stringify(ev_att))
    console.log('[ - EVIDENCE config - ]',       JSON.stringify(ev_cfg))
    console.log('[ - EVIDENCE wallets - ]',      JSON.stringify(ev_wal))

  } finally {
    await sb.from('invite_wallet_ledger').delete().eq('project_id', pid)
    await sb.from('projects').delete().eq('id', pid)
    await sb.from('accounts').delete().eq('id', acct_id)
    console.log('[ - INVITE E2E - ] cleanup done')
  }

  console.log(`[ - INVITE E2E - ] done: ${pass} passed, ${fail} failed`)
  process.exit(fail > 0 ? 1 : 0)

}

main().catch(e => { console.log('[ - INVITE E2E - ] crashed:', (e as Error).message); process.exit(1) })
