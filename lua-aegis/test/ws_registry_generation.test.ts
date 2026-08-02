import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import type { WebSocket }        from 'ws'

process.env.REDIS_URL = ''

class mock_socket {
  OPEN       = 1
  readyState = 1
  closed     : Array<{ code?: number; reason?: string }> = []
  sent       : unknown[] = []

  send(value: unknown): void {

    this.sent.push(value)

  }

  close(code?: number, reason?: string): void {

    this.closed.push({ code, reason })
    this.readyState = 3

  }
}

test('a replaced WebSocket cannot unregister or drive the current session socket', async () => {

  const __state = globalThis as unknown as {
    __aegis_ws_sockets?: Map<string, unknown>
    __aegis_ws_token_revocations?: Map<string, number>
  }
  __state.__aegis_ws_sockets = undefined
  __state.__aegis_ws_token_revocations = undefined

  const registry  = await import('@core/realtime/ws_registry')
  const session   = '11111111-1111-4111-8111-111111111111'
  const old_ws    = new mock_socket()
  const new_ws    = new mock_socket()
  const old_token = 'old-token'.repeat(4)
  const new_token = 'new-token'.repeat(4)
  const next_token = 'next-token'.repeat(4)

  registry.register_socket(session, old_ws as unknown as WebSocket, 'A'.repeat(32), old_token)
  assert.equal(registry.is_authenticated_duplicate(session, old_token), true)
  assert.equal(registry.is_authenticated_duplicate(session, new_token), false)

  registry.register_socket(session, new_ws as unknown as WebSocket, 'A'.repeat(32), new_token)

  assert.deepEqual(old_ws.closed, [{ code: 4000, reason: 'replaced_by_new_connection' }])
  assert.equal(registry.is_authenticated_duplicate(session, old_token), false)
  assert.equal(registry.is_authenticated_duplicate(session, new_token), true)
  assert.equal(registry.rotate_authenticated_token(session, next_token), true)
  assert.equal(registry.is_authenticated_duplicate(session, new_token), false)
  assert.equal(registry.is_authenticated_duplicate(session, next_token), true)
  assert.equal(registry.revoke_authenticated_token(session), true)
  assert.equal(registry.is_authenticated_duplicate(session, next_token), false)
  assert.equal(registry.rotate_authenticated_token(session, next_token), true)
  assert.equal(registry.unregister_socket(session, old_ws as unknown as WebSocket), false)
  assert.equal(registry.has_socket(session), true)
  assert.equal(registry.is_app_alive(session, old_ws as unknown as WebSocket), false)
  assert.equal(registry.is_app_alive(session, new_ws as unknown as WebSocket), true)
  assert.equal(registry.shutdown_socket_if_current(
    session,
    JSON.stringify({ k: 'key_banned' }),
    'user_banned',
    old_ws as unknown as WebSocket,
  ), 'stale')
  assert.equal(new_ws.sent.length, 0)
  assert.equal(registry.has_socket(session), true)
  new_ws.readyState = 3
  assert.equal(registry.shutdown_socket_if_current(
    session,
    JSON.stringify({ k: 'key_banned' }),
    'user_banned',
    new_ws as unknown as WebSocket,
  ), 'stale')
  assert.equal(registry.has_socket(session), false)
  const __live_state = globalThis as unknown as {
    __aegis_ws_sockets?: Map<string, unknown>
  }
  const live = __live_state.__aegis_ws_sockets?.get(session) as { ws_token?: unknown; ws_token_hash?: unknown }
  assert.equal(live.ws_token, undefined)
  assert.equal(Buffer.isBuffer(live.ws_token_hash), true)
  assert.equal(registry.is_authenticated_duplicate(session, new_token), false)
  assert.equal(registry.unregister_socket(session, new_ws as unknown as WebSocket), true)
  assert.equal(registry.has_socket(session), false)

})

test('terminal socket delivery closes and removes only the exact current generation', async () => {

  const __state = globalThis as unknown as {
    __aegis_ws_sockets?: Map<string, unknown>
    __aegis_ws_token_revocations?: Map<string, number>
  }
  __state.__aegis_ws_sockets = undefined
  __state.__aegis_ws_token_revocations = undefined

  const registry = await import('@core/realtime/ws_registry')
  const session  = '33333333-3333-4333-8333-333333333333'
  const ws       = new mock_socket()
  registry.register_socket(session, ws as unknown as WebSocket, 'B'.repeat(32), 'terminal-token'.repeat(3))

  assert.equal(registry.shutdown_socket_if_current(
    session,
    JSON.stringify({ k: 'script_inactive' }),
    'script_inactive',
    ws as unknown as WebSocket,
  ), 'delivered')
  assert.equal(ws.sent.length, 1)
  assert.deepEqual(ws.closed, [{ code: 4001, reason: 'session_terminated' }])
  assert.equal(registry.has_socket(session), false)

  const replacement = new mock_socket()
  assert.equal(registry.register_socket(
    session,
    replacement as unknown as WebSocket,
    'B'.repeat(32),
    'replacement-token'.repeat(3),
  ), false)
  assert.deepEqual(replacement.closed, [{ code: 1013, reason: 'session_revoking' }])

})
