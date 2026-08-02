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

class throwing_socket extends mock_socket {

  send(): void {

    throw new Error('send failed')

  }

}

const __token_dependencies = {
  clear_conditional: async () => true,
  clear_unconditional: async () => true,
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
  assert.equal((await registry.notify_generation_shutdown(
    session,
    JSON.stringify({ k: 'key_banned' }),
    'user_banned',
    old_ws as unknown as WebSocket,
    __token_dependencies,
  )).status, 'stale')
  assert.equal(new_ws.sent.length, 0)
  assert.equal(registry.has_socket(session), true)
  new_ws.readyState = 3
  assert.equal((await registry.notify_generation_shutdown(
    session,
    JSON.stringify({ k: 'key_banned' }),
    'user_banned',
    new_ws as unknown as WebSocket,
    __token_dependencies,
  )).status, 'stale')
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

test('terminal send failure preserves fallback while revoking the failed generation', async () => {

  const __state = globalThis as unknown as {
    __aegis_ws_sockets?: Map<string, unknown>
    __aegis_ws_token_revocations?: Map<string, number>
  }
  __state.__aegis_ws_sockets = undefined
  __state.__aegis_ws_token_revocations = undefined

  const registry = await import('@core/realtime/ws_registry')
  const session  = '33333333-3333-4333-8333-333333333333'
  const ws       = new throwing_socket()
  registry.register_socket(session, ws as unknown as WebSocket, 'B'.repeat(32), 'terminal-token'.repeat(3))

  const result = await registry.notify_generation_shutdown(
    session,
    JSON.stringify({ k: 'script_inactive' }),
    'script_inactive',
    ws as unknown as WebSocket,
    __token_dependencies,
  )
  assert.equal(result.status, 'send_failed')
  assert.equal(ws.sent.length, 0)
  assert.deepEqual(ws.closed, [{ code: 1013, reason: 'terminal_delivery_retry' }])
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

test('terminal delivery requires an acknowledgement from the exact socket generation', async () => {

  const __state = globalThis as unknown as {
    __aegis_ws_sockets?: Map<string, unknown>
    __aegis_ws_token_revocations?: Map<string, number>
  }
  __state.__aegis_ws_sockets = undefined
  __state.__aegis_ws_token_revocations = undefined

  const registry = await import('@core/realtime/ws_registry')
  const ak1      = await import('@core/crypto/ak1')
  const session  = '44444444-4444-4444-8444-444444444444'
  const key      = 'C'.repeat(32)
  const ws       = new mock_socket()
  const stale_ws = new mock_socket()
  registry.register_socket(session, ws as unknown as WebSocket, key, 'ack-token'.repeat(4))

  const pending = registry.notify_generation_shutdown(
    session,
    JSON.stringify({ k: 'key_banned' }),
    'user_banned',
    ws as unknown as WebSocket,
    __token_dependencies,
  )
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(ws.sent.length, 1)
  assert.equal(ws.closed.length, 0)

  const plain    = ak1.ak1_decrypt(String(ws.sent[0]), key)
  const envelope = JSON.parse(String(plain)) as { payload: string }
  const payload  = JSON.parse(envelope.payload) as { a?: unknown; k?: unknown }
  assert.equal(payload.k, 'key_banned')
  assert.match(String(payload.a), /^[0-9a-f]{24}$/)
  assert.equal(registry.acknowledge_terminal_delivery(
    session,
    String(payload.a),
    stale_ws as unknown as WebSocket,
  ), false)
  assert.equal(registry.acknowledge_terminal_delivery(
    session,
    String(payload.a),
    ws as unknown as WebSocket,
  ), true)

  const result = await pending
  assert.equal(result.status, 'delivered')
  assert.deepEqual(ws.closed, [{ code: 4001, reason: 'session_terminated' }])
  assert.equal(registry.has_socket(session), false)

})

test('concurrent terminal dispatches share one acknowledgement instead of overwriting it', async () => {

  const __state = globalThis as unknown as {
    __aegis_ws_sockets?: Map<string, unknown>
    __aegis_ws_token_revocations?: Map<string, number>
  }
  __state.__aegis_ws_sockets = undefined
  __state.__aegis_ws_token_revocations = undefined

  const registry = await import('@core/realtime/ws_registry')
  const ak1      = await import('@core/crypto/ak1')
  const session  = '88888888-8888-4888-8888-888888888888'
  const key      = 'H'.repeat(32)
  const ws       = new mock_socket()
  registry.register_socket(session, ws as unknown as WebSocket, key, 'concurrent-ack-token'.repeat(3))

  const first = registry.notify_generation_shutdown(
    session,
    JSON.stringify({ k: 'key_banned' }),
    'user_banned',
    ws as unknown as WebSocket,
    __token_dependencies,
  )
  const second = registry.notify_generation_shutdown(
    session,
    JSON.stringify({ k: 'script_inactive' }),
    'script_inactive',
    ws as unknown as WebSocket,
    __token_dependencies,
  )
  await new Promise(resolve => setImmediate(resolve))

  assert.equal(ws.sent.length, 1)
  const plain    = ak1.ak1_decrypt(String(ws.sent[0]), key)
  const envelope = JSON.parse(String(plain)) as { payload: string }
  const payload  = JSON.parse(envelope.payload) as { a?: unknown }
  assert.match(String(payload.a), /^[0-9a-f]{24}$/)
  assert.equal(registry.acknowledge_terminal_delivery(
    session,
    String(payload.a),
    ws as unknown as WebSocket,
  ), true)

  const [first_result, second_result] = await Promise.all([first, second])
  assert.equal(first_result.status, 'delivered')
  assert.equal(second_result.status, 'delivered')
  assert.equal(first_result.token_cleared, true)
  assert.equal(second_result.token_cleared, true)
  assert.deepEqual(ws.closed, [{ code: 4001, reason: 'session_terminated' }])

})

test('session-wide coalescing shares one unconditional token cleanup with a generation joiner', async () => {

  const __state = globalThis as unknown as {
    __aegis_ws_sockets?: Map<string, unknown>
    __aegis_ws_token_revocations?: Map<string, number>
  }
  __state.__aegis_ws_sockets = undefined
  __state.__aegis_ws_token_revocations = undefined

  const registry = await import('@core/realtime/ws_registry')
  const ak1      = await import('@core/crypto/ak1')
  const session  = '99999999-9999-4999-8999-999999999999'
  const key      = 'I'.repeat(32)
  const ws       = new mock_socket()
  let conditional_calls   = 0
  let unconditional_calls = 0
  const dependencies = {
    clear_conditional: async () => {

      conditional_calls++
      return true

    },
    clear_unconditional: async () => {

      unconditional_calls++
      return true

    },
  }
  registry.register_socket(session, ws as unknown as WebSocket, key, 'session-wide-ack-token'.repeat(3))

  const session_first = registry.notify_session_shutdown(
    session,
    JSON.stringify({ k: 'key_banned' }),
    'user_banned',
    dependencies,
  )
  const session_second = registry.notify_session_shutdown(
    session,
    JSON.stringify({ k: 'script_inactive' }),
    'script_inactive',
    dependencies,
  )
  const generation = registry.notify_generation_shutdown(
    session,
    JSON.stringify({ k: 'key_banned' }),
    'user_banned',
    ws as unknown as WebSocket,
    dependencies,
  )
  await new Promise(resolve => setImmediate(resolve))

  assert.equal(ws.sent.length, 1)
  const plain    = ak1.ak1_decrypt(String(ws.sent[0]), key)
  const envelope = JSON.parse(String(plain)) as { payload: string }
  const payload  = JSON.parse(envelope.payload) as { a?: unknown }
  assert.equal(registry.acknowledge_terminal_delivery(
    session,
    String(payload.a),
    ws as unknown as WebSocket,
  ), true)

  const [first_result, second_result, generation_result] = await Promise.all([
    session_first,
    session_second,
    generation,
  ])
  assert.equal(first_result.token_cleared, true)
  assert.equal(second_result.token_cleared, true)
  assert.equal(generation_result.token_cleared, true)
  assert.equal(conditional_calls, 0)
  assert.equal(unconditional_calls, 1)
  assert.deepEqual(ws.closed, [{ code: 4001, reason: 'session_terminated' }])

})

test('queue pumping routes a durable claim to the replacement socket generation', async () => {

  const __state = globalThis as unknown as {
    __aegis_ws_sockets?: Map<string, unknown>
    __aegis_ws_token_revocations?: Map<string, number>
  }
  __state.__aegis_ws_sockets = undefined
  __state.__aegis_ws_token_revocations = undefined

  const registry = await import('@core/realtime/ws_registry')
  const ak1      = await import('@core/crypto/ak1')
  const session  = '55555555-5555-4555-8555-555555555555'
  const old_key  = 'D'.repeat(32)
  const new_key  = 'E'.repeat(32)
  const old_ws   = new mock_socket()
  const new_ws   = new mock_socket()
  const claim = {
    session_id : session,
    claim_id   : 'replacement-claim',
    claim_until: new Date(Date.now() + 60_000).toISOString(),
    messages   : [{
      id          : '55555555-5555-4555-8555-555555555556',
      session_id  : session,
      project_id  : null,
      user_id     : null,
      payload     : JSON.stringify({ t: 'Replacement', d: 'Generation-safe delivery.' }),
      created_at  : new Date(Date.now() - 1_000).toISOString(),
      delivered_at: null,
      expires_at  : new Date(Date.now() + 60_000).toISOString(),
    }],
  }
  let release_claim: (value: typeof claim | null) => void = () => {}
  const claimed = new Promise<typeof claim | null>(resolve => { release_claim = resolve })
  const acknowledged: string[] = []

  registry.register_socket(session, old_ws as unknown as WebSocket, old_key, 'old-pump-token'.repeat(3))
  const pending = registry.pump_session(session, {
    claim: async () => claimed,
    acknowledge: async (_claim, message_id) => {

      acknowledged.push(message_id)
      return true

    },
    release: async () => {},
  })
  await new Promise(resolve => setImmediate(resolve))
  registry.register_socket(session, new_ws as unknown as WebSocket, new_key, 'new-pump-token'.repeat(3))
  release_claim(claim)

  assert.equal(await pending, true)
  assert.equal(old_ws.sent.length, 0)
  assert.equal(new_ws.sent.length, 1)
  const plain    = ak1.ak1_decrypt(String(new_ws.sent[0]), new_key)
  const envelope = JSON.parse(String(plain)) as { type?: unknown; payload?: unknown }
  assert.equal(envelope.type, 'message')
  assert.equal(envelope.payload, JSON.stringify({ t: 'Replacement', d: 'Generation-safe delivery.' }))
  assert.deepEqual(acknowledged, [claim.messages[0].id])

})

test('queue pumping releases a claim when no socket survives the claim wait', async () => {

  const __state = globalThis as unknown as {
    __aegis_ws_sockets?: Map<string, unknown>
    __aegis_ws_token_revocations?: Map<string, number>
  }
  __state.__aegis_ws_sockets = undefined
  __state.__aegis_ws_token_revocations = undefined

  const registry = await import('@core/realtime/ws_registry')
  const session  = '66666666-6666-4666-8666-666666666666'
  const ws       = new mock_socket()
  const claim = {
    session_id : session,
    claim_id   : 'missing-socket-claim',
    claim_until: new Date(Date.now() + 60_000).toISOString(),
    messages   : [{
      id          : '66666666-6666-4666-8666-666666666667',
      session_id  : session,
      project_id  : null,
      user_id     : null,
      payload     : JSON.stringify({ t: 'Retry', d: 'Keep this message.' }),
      created_at  : new Date(Date.now() - 1_000).toISOString(),
      delivered_at: null,
      expires_at  : new Date(Date.now() + 60_000).toISOString(),
    }],
  }
  let resolve_claim: (value: typeof claim | null) => void = () => {}
  const claimed = new Promise<typeof claim | null>(resolve => { resolve_claim = resolve })
  const released: string[][] = []
  let acknowledgements = 0

  registry.register_socket(session, ws as unknown as WebSocket, 'F'.repeat(32), 'missing-pump-token'.repeat(3))
  const pending = registry.pump_session(session, {
    claim      : async () => claimed,
    acknowledge: async () => {

      acknowledgements++
      return true

    },
    release: async (_claim, message_ids) => {

      released.push([...(message_ids ?? [])])

    },
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(registry.unregister_socket(session, ws as unknown as WebSocket), true)
  resolve_claim(claim)

  assert.equal(await pending, false)
  assert.equal(ws.sent.length, 0)
  assert.equal(acknowledgements, 0)
  assert.deepEqual(released, [[claim.messages[0].id]])

})

test('queue pumping releases an unacknowledged claim after a throwing send', async () => {

  const __state = globalThis as unknown as {
    __aegis_ws_sockets?: Map<string, unknown>
    __aegis_ws_token_revocations?: Map<string, number>
  }
  __state.__aegis_ws_sockets = undefined
  __state.__aegis_ws_token_revocations = undefined

  const registry = await import('@core/realtime/ws_registry')
  const session  = '77777777-7777-4777-8777-777777777777'
  const ws       = new throwing_socket()
  const claim = {
    session_id : session,
    claim_id   : 'throwing-socket-claim',
    claim_until: new Date(Date.now() + 60_000).toISOString(),
    messages   : [{
      id          : '77777777-7777-4777-8777-777777777778',
      session_id  : session,
      project_id  : null,
      user_id     : null,
      payload     : JSON.stringify({ t: 'Retry', d: 'Send failed.' }),
      created_at  : new Date(Date.now() - 1_000).toISOString(),
      delivered_at: null,
      expires_at  : new Date(Date.now() + 60_000).toISOString(),
    }],
  }
  const released: string[][] = []
  let acknowledgements = 0

  registry.register_socket(session, ws as unknown as WebSocket, 'G'.repeat(32), 'throwing-pump-token'.repeat(3))
  const delivered = await registry.pump_session(session, {
    claim      : async () => claim,
    acknowledge: async () => {

      acknowledgements++
      return true

    },
    release: async (_claim, message_ids) => {

      released.push([...(message_ids ?? [])])

    },
  })

  assert.equal(delivered, false)
  assert.equal(ws.sent.length, 0)
  assert.equal(acknowledgements, 0)
  assert.deepEqual(released, [[claim.messages[0].id]])

})

test('Postgres claim release restores each original ordering timestamp', async () => {

  const source = await import('node:fs/promises').then(fs => fs.readFile(
    new URL('../core/database/dal/outbound_messages.ts', import.meta.url),
    'utf8',
  ))
  const release = source.indexOf('export async function outbound_release_claim(')
  const restore = source.indexOf('.update({ created_at: message.created_at })', release)
  const ownership = source.indexOf(".eq('created_at', claim.claim_until)", restore)
  const heartbeat = source.indexOf(".lte('created_at',  __now_iso)")

  assert.ok(release >= 0)
  assert.ok(restore > release)
  assert.ok(ownership > restore)
  assert.ok(heartbeat >= 0)

})

test('Postgres claim acknowledgement restores the original ordering timestamp', async () => {

  const source = await import('node:fs/promises').then(fs => fs.readFile(
    new URL('../core/database/dal/outbound_messages.ts', import.meta.url),
    'utf8',
  ))
  const acknowledge = source.indexOf('export async function outbound_ack_claim(')
  const restore     = source.indexOf('created_at  : message.created_at', acknowledge)
  const delivered   = source.indexOf('delivered_at: new Date().toISOString()', restore)
  const ownership   = source.indexOf(".eq('created_at', claim.claim_until)", delivered)

  assert.ok(acknowledge >= 0)
  assert.ok(restore > acknowledge)
  assert.ok(delivered > restore)
  assert.ok(ownership > delivered)

})
