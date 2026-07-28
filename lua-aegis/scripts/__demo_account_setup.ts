// - demo account provisioner: a fully wired login-capable account for eyeballing the Invite Rewards - \\
// - economy + the storefront. NOT a test harness — it leaves the data in place so it can be logged   - \\
// - into via the dashboard. run:                                                                     - \\
// -   npx tsx --env-file=.env.local scripts/__demo_account_setup.ts create                            - \\
// -   npx tsx --env-file=.env.local scripts/__demo_account_setup.ts destroy                           - \\

import { randomBytes }        from 'crypto'
import { get_supabase }       from '@core/database/supabase'
import { hash_password }      from '@core/crypto/password'
import { encrypt_secret }     from '@core/crypto/secret_cipher'
import { store_config_upsert,
         store_gateway_upsert,
         store_product_create,
         store_discount_create } from '@core/database/dal/store'

// - fixed identity so the demo is reproducible and re-runnable. - \\
const __demo_email    = 'demo.rewards@luaegis.dev'
const __demo_username = 'demo_rewards'
const __demo_password = 'LuaAegisDemo!2026'
const __demo_plan     = 'max'

// - synthetic Discord snowflakes for the two seeded inviters (end-user layer). - \\
const __inviter_a = '900000000000000101'
const __inviter_b = '900000000000000102'
const __links     = { a: 'demorewardsAAA', b: 'demorewardsBBB' }

/**
 * @description delete every row an account owns across the invite + store + loader surfaces so a
 *   re-run of `create` starts clean. ordered child-first to respect FKs.
 * @param {string} account_id
 * @returns {Promise<void>}
 */
async function cleanup(account_id: string): Promise<void> {

  const sb = get_supabase()

  const { data: projs } = await sb.from('projects').select('id').eq('owner_id', account_id)
  for (const p of projs ?? []) {
    const pid = p.id as string
    await sb.from('invite_wallet_ledger').delete().eq('project_id', pid)
    await sb.from('invite_payouts').delete().eq('project_id', pid)
    await sb.from('invite_wallets').delete().eq('project_id', pid)
    await sb.from('invite_attributions').delete().eq('project_id', pid)
    await sb.from('invite_links').delete().eq('project_id', pid)
    await sb.from('invite_reward_configs').delete().eq('project_id', pid)
    await sb.from('users').delete().eq('project_id', pid)
    await sb.from('scripts').delete().eq('project_id', pid)
    await sb.from('projects').delete().eq('id', pid)
  }

  await sb.from('store_orders').delete().eq('account_id', account_id)
  await sb.from('store_discounts').delete().eq('account_id', account_id)
  await sb.from('store_products').delete().eq('account_id', account_id)
  await sb.from('store_gateways').delete().eq('account_id', account_id)
  await sb.from('store_config').delete().eq('account_id', account_id)
  await sb.from('unused_keys').delete().eq('owner_id', account_id)
  await sb.from('accounts').delete().eq('id', account_id)

}

/**
 * @description find the demo account id by its fixed email, if it already exists.
 * @returns {Promise<string | null>}
 */
async function find_demo(): Promise<string | null> {

  const sb = get_supabase()
  const { data } = await sb.from('accounts').select('id').eq('email', __demo_email).maybeSingle()
  return (data?.id as string | undefined) ?? null

}

/**
 * @description build the whole demo: verified login account -> project -> invite economy (points, with
 *   live wallet/ledger/leaderboard data) -> storefront (gateways + products + discount).
 * @returns {Promise<void>}
 */
async function create(): Promise<void> {

  const sb = get_supabase()

  // - idempotent: wipe any prior demo with the same email first. - \\
  const prior = await find_demo()
  if (prior) { console.log('[ - DEMO - ] existing demo found, cleaning up first:', prior); await cleanup(prior) }

  // - 1) verified email/password account on the max plan (nothing plan-gated). - \\
  const password_hash = await hash_password(__demo_password)
  const { data: acct, error: e_acct } = await sb.from('accounts')
    .insert({ username: __demo_username, email: __demo_email, password_hash, email_verified: true, plan: __demo_plan })
    .select('id').single()
  if (e_acct || !acct) { console.log('account insert failed:', e_acct?.message); process.exit(1) }
  const account = acct.id as string

  // - 2) a project + a script (the storefront sells a script; the invite economy is scoped to a project). - \\
  const { data: proj, error: e_proj } = await sb.from('projects')
    .insert({ owner_id: account, name: 'Demo Project' }).select('id').single()
  if (e_proj || !proj) { console.log('project insert failed:', e_proj?.message); await cleanup(account); process.exit(1) }
  const pid = proj.id as string

  const { data: scr, error: e_scr } = await sb.from('scripts')
    .insert({ project_id: pid, name: 'Demo Script' }).select('id').single()
  if (e_scr || !scr) { console.log('script insert failed:', e_scr?.message); await cleanup(account); process.exit(1) }
  const script = scr.id as string

  // - 3) invite rewards config: points economy, redeemable to whitelist days, funded by an owner budget. - \\
  const slug_token = randomBytes(16).toString('hex')
  const { error: e_cfg } = await sb.from('invite_reward_configs').insert({
    project_id                  : pid,
    enabled                     : true,
    slug                        : 'demo-rewards',
    slug_token                  : slug_token,
    qualify_mode                : 'redeem',
    reward_type                 : 'points',
    reward_currency             : 'points',
    reward_amount               : 10,
    rate_per_invite             : 10,
    redeem_reward_type          : 'whitelist_days',
    points_per_unit             : 10,
    budget_cap                  : 1000,
    milestones                  : [{ count: 3, bonus: 5 }, { count: 5, bonus: 10 }],
    per_inviter_cap             : 500,
    min_invitee_account_age_days: 7,
    payout_enabled              : false,
    min_payout_threshold        : 100,
    maturation_days             : 7,
    rules_text                  : 'Invite friends who redeem a key in the community. Each qualified invite earns 10 points. Hit 3 invites for a +5 bonus, 5 invites for a +10 bonus. Redeem 10 points for 1 day of whitelist time.',
  })
  if (e_cfg) { console.log('invite config insert failed:', e_cfg.message); await cleanup(account); process.exit(1) }

  // - two inviters, each holding a whitelist key (so redeem-to-days has something to extend). - \\
  const now_s = Math.floor(Date.now() / 1000)
  await sb.from('users').insert([
    { project_id: pid, discord_id: __inviter_a, discord_username: 'demo_inviter_alpha', status: 'active', key_expire: now_s + 7 * 86400 },
    { project_id: pid, discord_id: __inviter_b, discord_username: 'demo_inviter_bravo', status: 'active', key_expire: now_s + 3 * 86400 },
  ])
  await sb.from('invite_links').insert([
    { invite_code: __links.a, project_id: pid, guild_id: '111222333444555666', owner_discord_id: __inviter_a },
    { invite_code: __links.b, project_id: pid, guild_id: '111222333444555666', owner_discord_id: __inviter_b },
  ])

  // - attach + qualify helper: qualifying drives the real RPC so wallet/ledger/leaderboard fill in. - \\
  async function attach(invitee: string, inviter: string, code: string): Promise<void> {
    await sb.from('invite_attributions').insert({ project_id: pid, invitee_discord_id: invitee, inviter_discord_id: inviter, invite_code: code })
  }
  async function qualify(invitee: string): Promise<void> {
    await sb.rpc('invite_try_qualify', { p_project_id: pid, p_invitee_discord_id: invitee })
  }

  // - inviter A: 4 qualified (10 + 10 + 15@milestone + 10 = 45 pts) + 1 pending. - \\
  for (let i = 1; i <= 4; i += 1) { const id = `9000000000010001${i}`; await attach(id, __inviter_a, __links.a); await qualify(id) }
  await attach('90000000001000199', __inviter_a, __links.a)

  // - inviter B: 2 qualified (10 + 10 = 20 pts). - \\
  for (let i = 1; i <= 2; i += 1) { const id = `9000000000010002${i}`; await attach(id, __inviter_b, __links.b); await qualify(id) }

  // - 4) storefront: enabled config + two sandbox gateways + three products + a discount code. - \\
  await store_config_upsert(account, { enabled: true, require_discord: false })
  await store_gateway_upsert(account, 'midtrans', { credentials: encrypt_secret(JSON.stringify({ server_key: 'SB-Mid-server-demo' })), mode: 'sandbox', enabled: true })
  await store_gateway_upsert(account, 'stripe',   { credentials: encrypt_secret(JSON.stringify({ secret_key: 'sk_test_demo', webhook_secret: 'whsec_demo' })), mode: 'sandbox', enabled: true })
  await store_product_create({ account_id: account, project_id: pid, script_id: null, label: '7 Days',   duration_days: 7,    amount_cents: 5000,  currency: 'IDR', active: true, sort_order: 0 })
  await store_product_create({ account_id: account, project_id: pid, script_id: null, label: '30 Days',  duration_days: 30,   amount_cents: 15000, currency: 'IDR', active: true, sort_order: 1 })
  await store_product_create({ account_id: account, project_id: pid, script_id: null, label: 'Lifetime', duration_days: null, amount_cents: 45000, currency: 'IDR', active: true, sort_order: 2 })
  await store_discount_create({ account_id: account, code: 'HALFOFF', kind: 'percent', amount: 50, bonus_days: 0, max_redemptions: null, expires_at: null, active: true })

  // - evidence dump so the console shows the demo is alive. - \\
  const { data: wallets } = await sb.from('invite_wallets').select('owner_discord_id, balance, lifetime_earned, currency').eq('project_id', pid).order('balance', { ascending: false })
  const { data: lb }      = await sb.rpc('invite_leaderboard', { p_project_id: pid, p_limit: 10 })
  const { count: earns }  = await sb.from('invite_wallet_ledger').select('id', { count: 'exact', head: true }).eq('project_id', pid).eq('kind', 'earn')

  console.log('')
  console.log('==================== DEMO ACCOUNT READY ====================')
  console.log('  login email     :', __demo_email)
  console.log('  login password  :', __demo_password)
  console.log('  username        :', __demo_username)
  console.log('  plan            :', __demo_plan)
  console.log('  account id      :', account)
  console.log('  project id      :', pid, '(name: Demo Project)')
  console.log('  invite slug     : demo-rewards')
  console.log('  invite token    :', slug_token)
  console.log('  public invite   : /invite/demo-rewards')
  console.log('  wallets         :', JSON.stringify(wallets))
  console.log('  leaderboard     :', JSON.stringify(lb))
  console.log('  earn ledger rows:', earns)
  console.log('  store           : enabled, gateways [midtrans, stripe], 3 products, code HALFOFF')
  console.log('============================================================')
  process.exit(0)

}

/**
 * @description tear the demo account down completely.
 * @returns {Promise<void>}
 */
async function destroy(): Promise<void> {

  const id = await find_demo()
  if (!id) { console.log('[ - DEMO - ] no demo account found for', __demo_email); process.exit(0) }
  await cleanup(id)
  console.log('[ - DEMO - ] demo account removed:', id)
  process.exit(0)

}

const __cmd = process.argv[2]
if (__cmd === 'create')       create().catch(e  => { console.log('ERROR:', JSON.stringify(e, Object.getOwnPropertyNames(e))); process.exit(1) })
else if (__cmd === 'destroy') destroy().catch(e => { console.log('ERROR:', JSON.stringify(e, Object.getOwnPropertyNames(e))); process.exit(1) })
else { console.log('usage: create|destroy'); process.exit(1) }
