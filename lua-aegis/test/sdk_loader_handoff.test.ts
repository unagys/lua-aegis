import assert                                  from 'node:assert/strict'
import test                                    from 'node:test'
import { mint_sdk_loader_handoff,
         verify_sdk_loader_handoff }           from '@core/auth/sdk_loader_handoff'

const __script_id   = '11111111-1111-4111-8111-111111111111'
const __other_id    = '22222222-2222-4222-8222-222222222222'
const __user_key    = 'A'.repeat(32)
const __other_key   = 'B'.repeat(32)
const __fingerprint = 'c'.repeat(64)
const __other_fp    = 'd'.repeat(64)

test('LH2 handoff is opaque and bound to script, key, and executor fingerprint', () => {

  const token = mint_sdk_loader_handoff(__script_id, __user_key, __fingerprint)

  assert.match(token, /^LH2\./)
  assert.equal(token.includes(__user_key), false)
  assert.equal(verify_sdk_loader_handoff(token, __script_id, __user_key, __fingerprint), true)
  assert.equal(verify_sdk_loader_handoff(token, __other_id, __user_key, __fingerprint), false)
  assert.equal(verify_sdk_loader_handoff(token, __script_id, __other_key, __fingerprint), false)
  assert.equal(verify_sdk_loader_handoff(token, __script_id, __user_key, __other_fp), false)
  assert.equal(verify_sdk_loader_handoff(token.slice(0, -1) + 'x', __script_id, __user_key, __fingerprint), false)

})

test('LH2 handoff expires after its short replay window', () => {

  const __date_now = Date.now
  const __issued   = 1_800_000_000_000
  try {
    Date.now = () => __issued
    const token = mint_sdk_loader_handoff(__script_id, __user_key, __fingerprint)
    Date.now = () => __issued + 121_000
    assert.equal(verify_sdk_loader_handoff(token, __script_id, __user_key, __fingerprint), false)
  } finally {
    Date.now = __date_now
  }

})
