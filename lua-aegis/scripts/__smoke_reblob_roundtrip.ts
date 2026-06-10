// - THROWAWAY offline smoke test: proves the AK1 rekey cipher round-trips. - \\
// - mirrors the v9 /start reblob path: rk = derive_rekey_key(session_env_key, hwid), - \\
// - body = ak1_encrypt_b64(plaintext, rk), loader recovers via ak1_decrypt_b64(body, rk). - \\
// - ZERO prod risk: pure in-process crypto, no network, no DB, no env secrets. - \\

import { ak1_encrypt_b64, ak1_decrypt_b64 } from '../core/crypto/ak1'
import { derive_rekey_key }                  from '../core/crypto/derive_key'

// - test inputs: 64-hex session env key (matches derive_envelope_key output) + a hwid hash. - \\
const __test_session_env_key = 'a'.repeat(64)
const __test_hwid            = 'deadbeefcafef00d1234567890abcdef'

/**
 * @description run one encrypt→decrypt round-trip under a freshly derived rk and assert equality.
 * @param {string} label     - human label for the size case
 * @param {string} plaintext - simulated wrapped script body
 * @returns {boolean} true when decrypt output is byte-identical to input
 */
function run_case(label: string, plaintext: string): boolean {

  const rk      = derive_rekey_key(__test_session_env_key, __test_hwid)
  const blob    = ak1_encrypt_b64(plaintext, rk)
  const back    = ak1_decrypt_b64(blob, rk)
  const ok      = back === plaintext

  const summary = ok
    ? `PASS [${label}] in=${plaintext.length}B blob=${blob.length}B rk=${rk.length}hex`
    : `FAIL [${label}] in=${plaintext.length}B decrypt ${back === null ? 'returned null' : 'mismatch len=' + back.length}`

  console.log('[ - SMOKE - ] ' + summary)

  return ok

}

// - case 1: tiny string. case 2: ~200KB (realistic wrapped-body size). - \\
const __tiny  = 'return print("hello aegis")'
const __large = 'local x = "' + 'A'.repeat(200_000) + '" return x'

const __r_tiny  = run_case('tiny',  __tiny)
const __r_large = run_case('large_200kb', __large)

// - negative control: wrong rk must NOT round-trip (checksum / keystream divergence). - \\
const __wrong_rk = derive_rekey_key(__test_session_env_key, 'ffffffffffffffffffffffffffffffff')
const __wrong    = ak1_decrypt_b64(ak1_encrypt_b64(__tiny, __wrong_rk), derive_rekey_key(__test_session_env_key, __test_hwid))
const __r_neg    = __wrong !== __tiny
console.log('[ - SMOKE - ] ' + (__r_neg ? 'PASS [negative_control] wrong rk did not round-trip' : 'FAIL [negative_control] wrong rk decrypted'))

const __all_pass = __r_tiny && __r_large && __r_neg
console.log('[ - SMOKE - ] RESULT: ' + (__all_pass ? 'ALL PASS' : 'FAILURE'))
process.exit(__all_pass ? 0 : 1)
