import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import { readFile }              from 'node:fs/promises'
import { fileURLToPath }         from 'node:url'
import { dirname, resolve }      from 'node:path'

const __test_dir = dirname(fileURLToPath(import.meta.url))
const __root     = resolve(__test_dir, '..')

async function source(): Promise<string> {

  return readFile(resolve(__root, 'core/database/migrations/142_invite_cash_currency.sql'), 'utf8')

}

test('cash currency migration is additive and backfills legacy cash rows as IDR only', async () => {
  const sql = await source()

  assert.match(sql, /invite_reward_configs[\s\S]*add column if not exists cash_currency_code text not null default 'IDR'/)
  for (const table of ['invite_wallets', 'invite_wallet_ledger', 'invite_payouts']) {
    assert.match(sql, new RegExp(`alter table public\\.${table}[\\s\\S]*add column if not exists currency_code text`))
    assert.match(sql, new RegExp(`update public\\.${table}[\\s\\S]*set currency_code = 'IDR'[\\s\\S]*where currency = 'cash' and currency_code is null`))
  }

  assert.doesNotMatch(sql, /set currency_code = '(?!IDR)[A-Z]{3}'/)
  assert.doesNotMatch(sql, /delete\s+from|drop\s+(?:column|constraint)|truncate/i)
})

test('cash currency RPC replacements retain locks, idempotency, search paths, and grants', async () => {
  const sql = await source()

  const qualify_at = sql.indexOf('create or replace function public.invite_try_qualify(')
  const reverse_at = sql.indexOf('create or replace function public.invite_reverse_attribution(', qualify_at)
  const payout_at  = sql.indexOf('create or replace function public.invite_payout_request(', reverse_at)
  const settle_at  = sql.indexOf('create or replace function public.invite_payout_settle(', payout_at)
  const footer_at  = sql.indexOf('revoke execute on function', settle_at)

  assert.ok(qualify_at >= 0)
  assert.ok(reverse_at > qualify_at)
  assert.ok(payout_at > reverse_at)
  assert.ok(settle_at > payout_at)

  const qualify = sql.slice(qualify_at, reverse_at)
  const reverse = sql.slice(reverse_at, payout_at)
  const payout  = sql.slice(payout_at, settle_at)
  const settle  = sql.slice(settle_at, footer_at)

  assert.match(qualify, /from public\.invite_attributions[\s\S]*for update/)
  assert.match(qualify, /from public\.invite_reward_configs[\s\S]*for update/)
  assert.match(qualify, /from public\.invite_wallets[\s\S]*for update;[\s\S]*currency_mismatch/)
  assert.match(qualify, /on conflict \(idempotency_key\) where idempotency_key is not null do nothing/)
  assert.match(qualify, /currency_code[\s\S]*v_cfg\.cash_currency_code/)
  assert.match(reverse, /from public\.invite_attributions[\s\S]*for update/)
  assert.match(reverse, /on conflict \(idempotency_key\) where idempotency_key is not null do nothing/)
  assert.match(reverse, /coalesce\(v_wallet\.currency_code, v_cfg\.cash_currency_code\)/)
  assert.match(payout, /from public\.invite_wallets[\s\S]*for update/)
  assert.match(payout, /invite_payouts\(project_id, owner_discord_id, amount, currency, currency_code/)
  assert.match(settle, /from public\.invite_payouts where id = p_payout_id for update/)
  assert.match(settle, /v_payout\.currency_code/)

  for (const body of [qualify, reverse, payout, settle]) {
    assert.match(body, /security definer/)
    assert.match(body, /set search_path = public/)
  }

  for (const signature of [
    'invite_try_qualify\\(uuid, text, text, text\\)',
    'invite_reverse_attribution\\(uuid, text, text\\)',
    'invite_payout_request\\(uuid, text, bigint\\)',
    'invite_payout_settle\\(uuid, text, text\\)',
  ]) {
    assert.match(sql, new RegExp(`revoke execute on function public\\.${signature}\\s+from public, anon, authenticated`))
    assert.match(sql, new RegExp(`grant execute on function public\\.${signature}\\s+to service_role`))
  }
})
