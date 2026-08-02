import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import { map_active_session_target_snapshot } from '../core/database/dal/sessions'

const __session_id = '11111111-1111-4111-8111-111111111111'

test('active-session target mapper accepts exact populated and empty snapshots', () => {

  assert.deepEqual(map_active_session_target_snapshot([
    { session_id: __session_id, exact_count: '1' },
  ]), {
    session_ids: [__session_id],
    exact_count: 1,
    overflow   : false,
  })
  assert.deepEqual(map_active_session_target_snapshot([
    { session_id: null, exact_count: 0 },
  ]), {
    session_ids: [],
    exact_count: 0,
    overflow   : false,
  })

})

test('active-session target mapper rejects missing fields and malformed empty sentinels', () => {

  for (const rows of [
    [{ exact_count: 0 }],
    [{ session_id: null, exact_count: 0 }, { session_id: null, exact_count: 0 }],
    [{ session_id: null, exact_count: 1 }],
    [{ session_id: __session_id, exact_count: 0 }],
    [{ session_id: __session_id, exact_count: 1, extra: true }],
  ]) {
    assert.throws(() => map_active_session_target_snapshot(rows))
  }

})
