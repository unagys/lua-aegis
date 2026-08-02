import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import { readFile }              from 'node:fs/promises'
import { fileURLToPath }         from 'node:url'
import { dirname, resolve }      from 'node:path'
import * as active_policy        from '../core/security/active_session_policy'

const __test_dir = dirname(fileURLToPath(import.meta.url))
const __root     = resolve(__test_dir, '..')

function terminal_row(reason: string, outcome: string, extra: Record<string, unknown> = {}) {
  return {
    decision        : 'terminal',
    terminal_reason : reason,
    client_outcome  : outcome,
    expires_at      : null,
    kick_key        : null,
    kick_title      : null,
    kick_description: null,
    ...extra,
  }
}

test('active-session policy maps every stable terminal reason to its exact loader outcome', () => {
  const cases = [
    ['session_missing', 'expired'],
    ['session_scope_mismatch', 'expired'],
    ['session_protocol_invalid', 'expired'],
    ['session_not_started', 'expired'],
    ['session_auth_kind_invalid', 'expired'],
    ['session_expired', 'expired'],
    ['user_banned', 'key_banned'],
    ['user_frozen', 'key_invalid'],
    ['user_expired', 'key_expired'],
    ['user_missing', 'key_invalid'],
    ['user_scope_mismatch', 'key_invalid'],
    ['script_inactive', 'script_inactive'],
  ] as const

  for (const [reason, outcome] of cases) {
    assert.deepEqual(active_policy.map_active_session_policy_row(terminal_row(reason, outcome)), {
      decision: 'terminal',
      reason,
      outcome,
      payload: JSON.stringify({ k: outcome }),
    })
  }
})

test('active-session scheduled shutdown prefers a bounded key and otherwise uses bounded copy', () => {
  assert.deepEqual(active_policy.map_active_session_policy_row(terminal_row(
    'scheduled_shutdown',
    'expired',
    { kick_key: 'script_restarted' },
  )), {
    decision: 'terminal',
    reason  : 'scheduled_shutdown',
    outcome : 'expired',
    payload : JSON.stringify({ k: 'script_restarted' }),
  })

  assert.deepEqual(active_policy.map_active_session_policy_row(terminal_row(
    'scheduled_shutdown',
    'expired',
    { kick_title: 'Maintenance', kick_description: 'Please re-execute shortly.' },
  )), {
    decision: 'terminal',
    reason  : 'scheduled_shutdown',
    outcome : 'expired',
    payload : JSON.stringify({ t: 'Maintenance', d: 'Please re-execute shortly.' }),
  })
})

test('active-session policy treats malformed authority rows as unavailable', () => {
  const malformed = [
    null,
    [],
    { decision: 'allow', expires_at: null },
    { decision: 'allow', expires_at: 1785660000 },
    { decision: 'allow', expires_at: Number.MAX_SAFE_INTEGER + 1 },
    terminal_row('user_banned', 'key_invalid'),
    terminal_row('unknown_reason', 'expired'),
    terminal_row('user_banned', 'key_banned', { expires_at: 123 }),
    terminal_row('user_banned', 'key_banned', { kick_title: 'Injected' }),
    terminal_row('scheduled_shutdown', 'expired', { kick_title: 7 }),
    terminal_row('scheduled_shutdown', 'expired', { kick_description: 'x'.repeat(257) }),
    { decision: 'terminal', terminal_reason: 'user_banned', client_outcome: 'key_banned' },
    {
      decision        : 'allow',
      terminal_reason : 'user_banned',
      client_outcome  : null,
      expires_at      : 1785660000,
      kick_key        : null,
      kick_title      : null,
      kick_description: null,
    },
  ]
  for (const row of malformed) {
    assert.deepEqual(active_policy.map_active_session_policy_row(row), { decision: 'unavailable' })
  }
})

test('active-session policy accepts only a positive safe authoritative expiry', () => {
  assert.deepEqual(active_policy.map_active_session_policy_row({
    decision        : 'allow',
    terminal_reason : null,
    client_outcome  : null,
    expires_at      : '1785660000',
    kick_key        : null,
    kick_title      : null,
    kick_description: null,
  }), { decision: 'allow', expires_at: 1785660000 })
})

test('administrative active-session policies reuse the stable terminal mapping', () => {
  const cases = [
    ['user_banned', 'key_banned'],
    ['user_frozen', 'key_invalid'],
    ['user_expired', 'key_expired'],
    ['user_missing', 'key_invalid'],
    ['script_inactive', 'script_inactive'],
  ] as const

  for (const [reason, outcome] of cases) {
    assert.deepEqual(active_policy.administrative_active_session_policy(reason), {
      decision: 'terminal',
      reason,
      outcome,
      payload: JSON.stringify({ k: outcome }),
    })
  }
})

test('session creation centrally derives a fail-closed authority marker before persistence', async () => {
  const store = await readFile(resolve(__root, 'core/security/session_store.ts'), 'utf8')
  const v8    = await readFile(resolve(__root, 'controller/v8/v8.auth_init.controller.ts'), 'utf8')
  const v9    = await readFile(resolve(__root, 'controller/v9/v9.auth_init.controller.ts'), 'utf8')

  assert.match(store, /data\.user_id != null[\s\S]*\? 'claimed'/)
  assert.match(store, /data\.key_id == null && data\.key_label === 'ffa'[\s\S]*\? 'ffa'/)
  assert.match(store, /session authority could not be derived from its authenticated path/)
  assert.match(store, /auth_kind\s+: __auth_kind/)
  for (const controller of [v8, v9]) {
    assert.match(controller, /key_label\s+: 'ffa'/)
    assert.doesNotMatch(controller, /auth_kind\s+:/)
  }
})

test('non-renewing active-session checks use the dedicated RPC without cache renewal side effects', async () => {
  const policy = await readFile(resolve(__root, 'core/security/active_session_policy.ts'), 'utf8')
  const start  = policy.indexOf('export async function check_active_session_policy(')
  const end    = policy.indexOf('export async function stamp_shadow_session_authority(', start)
  const body   = policy.slice(start, end)

  assert.ok(start >= 0)
  assert.match(body, /rpc\('v9_check_active_session_policy'/)
  assert.match(body, /p_session_id\s+: session_id/)
  assert.match(body, /p_expected_project_id: project_id/)
  assert.match(body, /map_active_session_policy_row\(data\[0\]\)/)
  assert.doesNotMatch(body, /session_cache_invalidate|session_refresh|p_extend_s/)
})
