import assert             from 'node:assert/strict'
import test               from 'node:test'
import type { WebSocket } from 'ws'
import {
  dispatch_active_session_terminal,
  type active_session_terminal_dependencies,
} from '../core/security/active_session_terminal'

const __session_id = '11111111-1111-4111-8111-111111111111'
const __project_id = '22222222-2222-4222-8222-222222222222'
const __policy = {
  decision: 'terminal' as const,
  reason  : 'user_banned' as const,
  outcome : 'key_banned' as const,
  payload : JSON.stringify({ k: 'key_banned' }),
}

function dependencies_fixture(

  status       : 'delivered' | 'missing' | 'send_failed' | 'stale',
  calls        : string[],
  token_cleared = true,

): active_session_terminal_dependencies {

  return {
    enqueue: async input => {

      calls.push('enqueue:' + input.session_id)

    },
    notify: async (session_id, _payload, _reason, expected_socket) => {

      calls.push('notify:' + session_id + ':' + String(expected_socket != null))
      return { status, token_cleared }

    },
    expire: async (session_id, project_id) => {

      calls.push('expire:' + session_id + ':' + project_id)
      return true

    },
    record: result => {

      calls.push('record:' + result.failures)

    },
  }

}

test('terminal dispatcher preserves queue, exact notification, and expiration order', async () => {

  const calls           : string[] = []
  const expected_socket = {} as WebSocket
  const result = await dispatch_active_session_terminal({
    project_id     : __project_id,
    policy         : __policy,
    targets        : { session_ids: [__session_id], exact_count: 1, overflow: false },
    expected_socket,
  }, dependencies_fixture('delivered', calls))

  assert.deepEqual(calls, [
    'notify:' + __session_id + ':true',
    'expire:' + __session_id + ':' + __project_id,
    'record:0',
  ])
  assert.equal(result.notified_count, 1)
  assert.equal(result.expired_count, 1)
  assert.equal(result.deferred_count, 0)
  assert.equal(result.failures, 0)

})

test('registry misses leave the row loadable for authenticated HTTP delivery', async () => {

  const calls  : string[] = []
  const result = await dispatch_active_session_terminal({
    project_id: __project_id,
    policy    : __policy,
    targets   : { session_ids: [__session_id], exact_count: 1, overflow: false },
  }, dependencies_fixture('missing', calls))

  assert.deepEqual(calls, [
    'enqueue:' + __session_id,
    'notify:' + __session_id + ':false',
    'record:0',
  ])
  assert.equal(result.deferred_count, 1)
  assert.equal(result.expired_count, 0)
  assert.equal(result.failures, 0)

})

test('stale socket callbacks do not revoke or expire a replacement generation', async () => {

  const calls  : string[] = []
  const result = await dispatch_active_session_terminal({
    project_id     : __project_id,
    policy         : __policy,
    targets        : { session_ids: [__session_id], exact_count: 1, overflow: false },
    expected_socket: {} as WebSocket,
  }, dependencies_fixture('stale', calls, false))

  assert.deepEqual(calls, [
    'notify:' + __session_id + ':true',
    'record:0',
  ])
  assert.equal(result.stale_count, 1)
  assert.equal(result.token_clear_failures, 0)
  assert.equal(result.expired_count, 0)
  assert.equal(result.failures, 0)

})

test('token cleanup failure is visible while a delivered terminal session still expires', async () => {

  const calls  : string[] = []
  const result = await dispatch_active_session_terminal({
    project_id: __project_id,
    policy    : __policy,
    targets   : { session_ids: [__session_id], exact_count: 1, overflow: false },
  }, dependencies_fixture('delivered', calls, false))

  assert.equal(result.notified_count, 1)
  assert.equal(result.expired_count, 1)
  assert.equal(result.token_clear_failures, 1)
  assert.equal(result.failures, 1)

})

test('generation send failure queues fallback delivery without expiring the HTTP-readable row', async () => {

  const calls  : string[] = []
  const result = await dispatch_active_session_terminal({
    project_id     : __project_id,
    policy         : __policy,
    targets        : { session_ids: [__session_id], exact_count: 1, overflow: false },
    expected_socket: {} as WebSocket,
  }, dependencies_fixture('send_failed', calls))

  assert.deepEqual(calls, [
    'notify:' + __session_id + ':true',
    'enqueue:' + __session_id,
    'record:1',
  ])
  assert.equal(result.deferred_count, 1)
  assert.equal(result.expired_count, 0)
  assert.equal(result.failures, 1)

})

test('terminal dispatcher rejects inconsistent or duplicate target snapshots', async () => {

  const dependencies = dependencies_fixture('delivered', [])
  await assert.rejects(() => dispatch_active_session_terminal({
    project_id: __project_id,
    policy    : __policy,
    targets   : { session_ids: [__session_id], exact_count: 2, overflow: false },
  }, dependencies), /invalid target snapshot/)

  await assert.rejects(() => dispatch_active_session_terminal({
    project_id: __project_id,
    policy    : __policy,
    targets   : { session_ids: [__session_id, __session_id], exact_count: 2, overflow: false },
  }, dependencies), /invalid session identity/)

})

test('terminal dispatcher reports every target beyond the bounded immediate fan-out', async () => {

  const session_ids = Array.from({ length: 1000 }, (_, index) => {
    const suffix = String(index + 1).padStart(12, '0')
    return '11111111-1111-4111-8111-' + suffix
  })
  const calls  : string[] = []
  const result = await dispatch_active_session_terminal({
    project_id: __project_id,
    policy    : __policy,
    targets   : { session_ids, exact_count: 1003, overflow: true },
  }, dependencies_fixture('missing', calls))

  assert.equal(result.targeted_count, 1000)
  assert.equal(result.unprocessed_count, 3)
  assert.equal(result.overflow, true)
  assert.equal(result.deferred_count, 1000)
  assert.equal(result.failures, 3)

})

test('bounded terminal sweeps stay within four acknowledgement windows', async () => {

  const source = await import('node:fs/promises').then(fs => fs.readFile(
    new URL('../core/security/active_session_terminal.ts', import.meta.url),
    'utf8',
  ))
  const match = /const __dispatch_concurrency\s+=\s+(\d+)/.exec(source)
  assert.ok(match)
  assert.ok(Number(match[1]) >= 250)

})
