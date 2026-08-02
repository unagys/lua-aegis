import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import { hmac_hex,
         open_v9 }               from '@core/crypto/envelope'

function signed_envelope(ts: number): string {

  const __body  = '{}'
  const __nonce = 'a'.repeat(32)
  const __key   = 'b'.repeat(64)
  const __sig   = hmac_hex(__key, `${__body}|${ts}|${__nonce}`)
  return JSON.stringify({ b: __body, ts, n: __nonce, sig: __sig })

}

test('envelope freshness failures report bounded clock skew without exposing envelope contents', () => {

  const __date_now = Date.now
  const __now      = 1_700_000_000
  Date.now = () => __now * 1000
  try {
    const __future = open_v9(signed_envelope(__now + 120), 'b'.repeat(64))
    const __stale  = open_v9(signed_envelope(__now - 120), 'b'.repeat(64))
    const __capped = open_v9(signed_envelope(__now + 1_000_000), 'b'.repeat(64))

    assert.deepEqual(__future, { ok: false, reason: 'future', skew_s: 120 })
    assert.deepEqual(__stale,  { ok: false, reason: 'stale',  skew_s: -120 })
    assert.deepEqual(__capped, { ok: false, reason: 'future', skew_s: 86_400 })
  } finally {
    Date.now = __date_now
  }

})
