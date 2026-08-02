import assert                from 'node:assert/strict'
import test                  from 'node:test'
import * as ws_admission     from '@core/realtime/ws_upgrade_admission'

test('WebSocket upgrade admission preserves healthy owners and serializes candidates', () => {

  const __healthy_session = '11111111-1111-4111-8111-111111111111'
  const __pending_session = '22222222-2222-4222-8222-222222222222'

  assert.equal(ws_admission.claim_ws_upgrade(__healthy_session, true), false)
  assert.equal(ws_admission.claim_ws_upgrade(__healthy_session, false), true)
  ws_admission.release_ws_upgrade(__healthy_session)

  assert.equal(ws_admission.claim_ws_upgrade(__pending_session, false), true)
  assert.equal(ws_admission.claim_ws_upgrade(__pending_session, false), false)
  ws_admission.release_ws_upgrade(__pending_session)
  assert.equal(ws_admission.claim_ws_upgrade(__pending_session, false), true)
  ws_admission.release_ws_upgrade(__pending_session)

})
