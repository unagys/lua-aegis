import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import type { WebSocket }        from 'ws'

class mock_socket {
  OPEN       = 1
  readyState = 1
  closed     : Array<{ code?: number; reason?: string }> = []

  close(code?: number, reason?: string): void {

    this.closed.push({ code, reason })
    this.readyState = 3

  }
}

test('a replaced WebSocket cannot unregister or drive the current session socket', async () => {

  const __state = globalThis as unknown as {
    __aegis_ws_sockets?: Map<string, unknown>
  }
  __state.__aegis_ws_sockets = undefined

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
  const __live_state = globalThis as unknown as {
    __aegis_ws_sockets?: Map<string, unknown>
  }
  const live = __live_state.__aegis_ws_sockets?.get(session) as { ws_token?: unknown; ws_token_hash?: unknown }
  assert.equal(live.ws_token, undefined)
  assert.equal(Buffer.isBuffer(live.ws_token_hash), true)
  new_ws.readyState = 3
  assert.equal(registry.is_authenticated_duplicate(session, new_token), false)
  assert.equal(registry.unregister_socket(session, new_ws as unknown as WebSocket), true)
  assert.equal(registry.has_socket(session), false)

})
