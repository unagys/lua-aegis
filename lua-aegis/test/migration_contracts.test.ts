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
