import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import { readFile }              from 'node:fs/promises'
import { fileURLToPath }         from 'node:url'
import { dirname, resolve }      from 'node:path'

const __test_dir = dirname(fileURLToPath(import.meta.url))
const __root     = resolve(__test_dir, '..')

async function source(path: string): Promise<string> {
  return readFile(resolve(__root, path), 'utf8')
}

test('collaboration migration reserves seats under an owner row lock', async () => {
  const sql       = await source('core/database/migrations/115_workspace_collaboration.sql')
  const lock_at   = sql.indexOf('where id = p_owner_id for update')
  const count_at  = sql.indexOf('select\n    (select count(*) from public.workspace_memberships')
  const insert_at = sql.indexOf('insert into public.workspace_invitations')
  assert.ok(lock_at >= 0)
  assert.ok(count_at > lock_at)
  assert.ok(insert_at > count_at)
  assert.match(sql, /accepted_at is null[\s\S]*revoked_at is null[\s\S]*expires_at > now\(\)/)
  const resend = sql.slice(sql.indexOf('create or replace function public.workspace_resend_invitation'))
  assert.ok(resend.indexOf('where id = p_owner_id for update') < resend.indexOf('if v_invitation.expires_at <= now()'))
  assert.match(resend, /seat_limit_reached/)
})

test('workspace discovery preserves the implicit owner when collaboration storage is unavailable', async () => {
  const dal = await source('core/database/dal/workspaces.ts')
  assert.match(dal, /const own_workspace = workspace_owner_summary\(actor\)/)
  assert.match(dal, /if \(error\) return \[own_workspace\]/)
})

test('execution writer is idempotent and locks a script before selecting a reset', async () => {
  const sql         = await source('core/database/migrations/116_execution_resets.sql')
  const lock_at     = sql.indexOf('for update of s;')
  const receipt_at  = sql.indexOf('on conflict (script_id, execution_key) do nothing')
  const reset_at    = sql.indexOf('select r.id into v_reset_id')
  const activity_at = sql.indexOf('insert into public.activity')
  assert.ok(lock_at >= 0)
  assert.ok(receipt_at > lock_at)
  assert.ok(reset_at > receipt_at)
  assert.ok(activity_at > reset_at)
  assert.match(sql.slice(activity_at, activity_at + 700), /clock_timestamp\(\)/)
  assert.doesNotMatch(sql, /p_key_id|kind, project_id, script_id, user_id, key_id/)
  assert.doesNotMatch(sql, /delete\s+from\s+public\.activity/i)
})

test('every successful execution entry path uses the transactional writer', async () => {
  const paths = [
    'controller/v8/v8.auth_start.controller.ts',
    'controller/v9/v9.auth_start.controller.ts',
    'controller/v3/keys/v3.keys_validate.controller.ts',
  ]
  for (const path of paths) {
    const contents = await source(path)
    assert.match(contents, /activity_log_event\(\{/)
    assert.doesNotMatch(contents, /script_increment_total_executions\(/)
    assert.doesNotMatch(contents, /user_increment_total_executions\(/)
    assert.match(contents, /execution metrics failed|Execution could not be recorded/)
  }
})

test('reset RPC locks scripts in stable order before writing its boundary', async () => {
  const sql       = await source('core/database/migrations/116_execution_resets.sql')
  const function_at = sql.indexOf('create or replace function public.reset_execution_metrics')
  const body      = sql.slice(function_at)
  const order_at  = body.indexOf('order by s.id')
  const lock_at   = body.indexOf('for update of s')
  const insert_at = body.indexOf('insert into public.execution_resets')
  assert.ok(order_at >= 0)
  assert.ok(lock_at > order_at)
  assert.ok(insert_at > lock_at)
  assert.match(body, /analytics_snapshot/)
})

test('invite reversal is serialized, service-role only, and fails closed at the API boundary', async () => {
  const sql        = await source('core/database/migrations/131_invite_reversal.sql')
  const controller = await source('controller/v3/invites/v3.invite_reverse.controller.ts')
  const middleware = await source('middleware.ts')

  const qualify_at  = sql.indexOf('create or replace function public.invite_try_qualify(')
  const config_lock = sql.indexOf('from public.invite_reward_configs', qualify_at)
  const payout_at   = sql.indexOf('insert into public.invite_wallet_ledger', qualify_at)
  assert.ok(qualify_at >= 0)
  assert.ok(config_lock > qualify_at)
  assert.ok(payout_at > config_lock)
  assert.match(sql.slice(config_lock, payout_at), /for update/)

  assert.match(sql, /revoke execute on function public\.invite_reverse_attribution\(uuid, text, text\)\s+from public, anon, authenticated/)
  assert.match(sql, /grant execute on function public\.invite_reverse_attribution\(uuid, text, text\)\s+to service_role/)

  const persist_at = controller.indexOf('const result = await reverse_invite')
  const reject_at  = controller.indexOf('if (!result)')
  const accept_at  = controller.indexOf('accepted: true')
  assert.ok(persist_at >= 0)
  assert.ok(reject_at > persist_at)
  assert.ok(accept_at > reject_at)
  assert.match(controller.slice(reject_at, accept_at), /status: 500/)
  assert.ok(middleware.includes('/^\\/api\\/v3\\/projects\\/[^/]+\\/invites\\/reverse$/'))
})

test('active-session policy migration is additive, locked, scoped, and service-role only', async () => {
  const sql = await source('core/database/migrations/137_v9_active_session_policy.sql')
  const indexes = await source('core/database/migrations/138_v9_active_session_policy_indexes.sql')

  assert.match(sql, /alter table public\.sessions[\s\S]*add column if not exists auth_kind text/)
  assert.match(sql, /check \(auth_kind in \('claimed', 'ffa'\)\)/)
  assert.match(sql, /check \(auth_kind in \('claimed', 'ffa'\)\) not valid/)
  assert.match(sql, /validate constraint sessions_auth_kind_check/)
  assert.doesNotMatch(sql, /update public\.sessions[\s\S]*set auth_kind[\s\S]*where auth_kind is null;[\s\S]*create or replace function public\.v9_stamp/i)
  assert.doesNotMatch(sql, /delete\s+from|drop\s+column|truncate/i)

  const policy_at = sql.indexOf('create or replace function public.v9_refresh_active_session_policy(')
  const policy    = sql.slice(policy_at, sql.indexOf('create or replace function public.v9_active_sessions_for_user', policy_at))
  const session_lock_at = policy.indexOf('from public.sessions')
  const user_lock_at    = policy.indexOf('from public.users u')
  const script_lock_at  = policy.indexOf('from public.scripts s')
  const update_at       = policy.indexOf('update public.sessions s')
  assert.ok(policy_at >= 0)
  assert.ok(session_lock_at >= 0)
  assert.ok(user_lock_at > session_lock_at)
  assert.ok(script_lock_at > user_lock_at)
  assert.ok(update_at > script_lock_at)
  assert.match(policy.slice(session_lock_at, user_lock_at), /for update/)
  assert.match(policy.slice(user_lock_at, script_lock_at), /for share/)
  assert.match(policy.slice(script_lock_at, update_at), /for share/)
  assert.match(policy, /v_user_key_expire is not null and v_user_key_expire < v_now/)
  assert.match(policy, /if v_session_auth_kind = 'claimed' then[\s\S]*from public\.users u[\s\S]*for share/)
  assert.match(policy, /from public\.scripts s[\s\S]*v_script_status <> 'active'/)
  assert.match(policy, /v_now := floor\(extract\(epoch from clock_timestamp\(\)\)\)::bigint/)
  assert.doesNotMatch(policy, /select \*|%rowtype/i)
  assert.match(policy, /set search_path = public/)
  assert.match(policy, /into[\s\S]*v_kick_key,[\s\S]*v_kick_title,[\s\S]*v_kick_description/)
  assert.match(policy, /terminal_reason := 'scheduled_shutdown';[\s\S]*kick_key\s+:= v_kick_key;[\s\S]*return next;/)

  for (const signature of [
    'v9_stamp_active_session_auth_kind\\(text, uuid\\)',
    'session_clear_ws_token_atomic\\(text, text\\)',
    'v9_refresh_active_session_policy\\(text, uuid, integer\\)',
    'v9_active_sessions_for_user\\(uuid, uuid\\)',
    'v9_active_sessions_for_script\\(uuid, uuid\\)',
    'v9_active_claimed_sessions_for_project\\(uuid\\)',
  ]) {
    assert.match(sql, new RegExp(`revoke execute on function public\\.${signature} from public, anon, authenticated`))
    assert.match(sql, new RegExp(`grant execute on function public\\.${signature} to service_role`))
  }
  assert.match(sql, /session_clear_ws_token_atomic[\s\S]*metadata = coalesce\(s\.metadata, '\{\}'::jsonb\) - 'ws_token'/)
  assert.match(sql, /p_expected_token_hash[\s\S]*encode\(sha256\(convert_to\(coalesce\(s\.metadata->>'ws_token', ''\), 'UTF8'\)\), 'hex'\)/)
  assert.doesNotMatch(sql, /create index/)
  assert.match(indexes, /create index concurrently if not exists idx_sessions_v9_policy_user[\s\S]*\(project_id, user_id, created_at desc, session_id\)/)
  assert.match(indexes, /create index concurrently if not exists idx_sessions_v9_policy_script[\s\S]*\(project_id, script_id, created_at desc, session_id\)/)
  assert.match(indexes, /create index concurrently if not exists idx_sessions_v9_policy_claimed[\s\S]*auth_kind = 'claimed'/)
})

test('active-session target snapshots return one exact bounded project-scoped view', async () => {
  const sql = await source('core/database/migrations/137_v9_active_session_policy.sql')

  for (const name of [
    'v9_active_sessions_for_user',
    'v9_active_sessions_for_script',
    'v9_active_claimed_sessions_for_project',
  ]) {
    const start = sql.indexOf(`create or replace function public.${name}`)
    const end   = sql.indexOf('create or replace function public.', start + 40)
    const body  = sql.slice(start, end < 0 ? sql.indexOf('revoke execute', start) : end)
    assert.ok(start >= 0)
    assert.match(body, /with matching as materialized/)
    assert.match(body, /s\.project_id = p_project_id/)
    assert.match(body, /select count\(\*\)::bigint as exact_count from matching/)
    assert.match(body, /order by matching\.created_at desc, matching\.session_id asc[\s\S]*limit 1000/)
    assert.match(body, /from total[\s\S]*left join limited on true/)
  }
})
