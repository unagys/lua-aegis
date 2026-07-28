# 05 backend suites — automated assertion evidence

run date: 2026-07-28 (asia/jakarta)
package: `lua-aegis/`
runner: `npx tsx --env-file=.env.local scripts/<name>.ts`
target db: production supabase (suites create and clean up their own throwaway rows by design)

## summary

| suite | exit code | assertions passed | assertions failed | verdict |
|---|---|---|---|---|
| `__store_gateway_selftest` | 0 | 34 | 0 | pass |
| `__store_e2e_selftest` | 1 | 9 | 8 | fail |
| `__store_deep_selftest` | 1 | 30 | 6 | fail |
| `__store_test_mode_selftest` | 0 | 22 | 0 | pass |
| `__invite_deep_selftest` | 0 | 37 | 0 | pass |
| `__referral_reserve_selftest` | 0 | 11 | 0 | pass |
| `__ad_bypass_selftest` | 0 | 22 | 0 | pass |
| total | — | 165 | 14 | — |

total assertions across all suites: 179 (165 passed, 14 failed).

both failures share one root cause: the two suites seed a store-owning account with `plan: 'free'`, and the new marketplace gate now closes a free-plan storefront. see the `plan:` audit below.

## plan audit (read this first)

`scripts/__store_ui_fixture.ts` was corrected to seed `plan: 'pro'` (line 19), so its store is open under the new marketplace gate. grepping the seven listed suites for `plan:` shows two of them still seed a store-owning account at `plan: 'free'`:

| suite | seeded plan | account is store owner? | effect of the marketplace gate |
|---|---|---|---|
| `__store_gateway_selftest` | none (pure logic, no db account) | no | none |
| `__store_e2e_selftest` | `free` (line 67, `__selftest_store__`) | yes | storefront closed — front-door assertions fail |
| `__store_deep_selftest` | `free` (line 73) | yes | storefront closed — front-door assertions fail |
| `__store_test_mode_selftest` | none | no | none |
| `__invite_deep_selftest` | `free` (line 23, `__selftest_invite__`) | no (inviter account) | none — no storefront path exercised |
| `__referral_reserve_selftest` | `free` (line 26, `__selftest_referral__`) | no (referral-credit account) | none — no storefront path exercised |
| `__ad_bypass_selftest` | `free` (line 263) | no (ad-reward owner) | none — no storefront path exercised |

finding: unlike the fixture, `__store_e2e_selftest` and `__store_deep_selftest` were not updated to `pro`. they are not silently passing for the wrong reason — they fail loudly, because they assert the storefront is enabled and can create intents / redeem free codes, and the free-plan gate now blocks exactly those front-door paths. the webhook-mint paths in both suites still pass, because a signed gateway webhook bypasses the availability gate. the other three free-plan suites (invite, referral, ad-bypass) do not own or open a storefront, so the gate does not touch them and their passes are legitimate.

recommendation (not applied — read-only run): bump the seeded plan in `__store_e2e_selftest.ts` (line 67) and `__store_deep_selftest.ts` (line 73) from `free` to `pro`, matching the fixture, so the front-door assertions test an open storefront again.

## per-suite detail

### 1. `__store_gateway_selftest` — pass

command:
```
cd /Users/hillaryabigail/Downloads/lua-aegis-stack/lua-aegis && npx tsx --env-file=.env.local scripts/__store_gateway_selftest.ts > /tmp/suite___store_gateway_selftest.txt 2>&1; echo "exit=$?"
```
exit code: 0 — assertions: 34 passed, 0 failed.
pure webhook/amount logic (midtrans, xendit, stripe, paypal, tebex), no db account seeded, no residue.

final summary line, verbatim:
```
[ - SELFTEST - ] done: 34 passed, 0 failed
```

### 2. `__store_e2e_selftest` — fail

command:
```
cd /Users/hillaryabigail/Downloads/lua-aegis-stack/lua-aegis && npx tsx --env-file=.env.local scripts/__store_e2e_selftest.ts > /tmp/suite___store_e2e_selftest.txt 2>&1; echo "exit=$?"
```
exit code: 1 — assertions: 9 passed, 8 failed.

the failing assertions are the storefront front door for the free-plan account (availability listing, gateway/currency listing, discount lookup, free-code redeem). the webhook-mint, amount-mismatch, forged-signature, and refund paths still pass because a signed webhook skips the availability gate.

failing lines, verbatim:
```
[ - E2E - ] availability
  FAIL 200 + enabled
  FAIL lists the IDR product
  FAIL lists both gateways
  FAIL midtrans carries IDR list
  FAIL discount check finds code
  FAIL paypal+IDR -> GATEWAY_CURRENCY 409
...
[ - E2E - ] free code redeem
  FAIL redeem -> key + claim_url
  FAIL redeem cap 1 -> second rejected
```

final summary line, verbatim:
```
[ - E2E - ] done: 9 passed, 8 failed
```

cleanup / residue: the suite reported clean teardown — `[ - E2E - ] cleanup done (account removed)`. no residue reported.

### 3. `__store_deep_selftest` — fail

command:
```
cd /Users/hillaryabigail/Downloads/lua-aegis-stack/lua-aegis && npx tsx --env-file=.env.local scripts/__store_deep_selftest.ts > /tmp/suite___store_deep_selftest.txt 2>&1; echo "exit=$?"
```
exit code: 1 — assertions: 30 passed, 6 failed.

the six failures are the free-code redeem race (suite 4) and the intent + discount front door (suite 6) — the same free-plan gate closure. every webhook-mint, double-mint race, capacity park/release, cross-account isolation, discord path, and refund-revoke assertion still passes.

failing lines, verbatim:
```
[ - DEEP - ] suite 4: free-code redeem race
  FAIL exactly ONE free redeem succeeds (cap=1)
  FAIL exactly ONE free key minted
...
[ - DEEP - ] suite 6: intent + discounts
  FAIL midtrans+USD intent → GATEWAY_CURRENCY 409
  FAIL 100%-off → minted immediately (no gateway)
  FAIL bonus_days applied (35d expiry)
  ok   50%-off → no immediate mint (real gateway hop, 502 w/ fake creds)
  FAIL discount enforced server-side: order persisted at 7500 IDR
```

final summary line, verbatim:
```
[ - DEEP - ] done: 30 passed, 6 failed
```

cleanup / residue: the suite printed no explicit end-of-run cleanup line (unlike e2e/invite/referral, which confirm "cleanup done"). it did not report leftover residue. worth a manual spot-check of the `deep_*` order refs and their `__selftest` accounts if a fully clean db matters.

### 4. `__store_test_mode_selftest` — pass

command:
```
cd /Users/hillaryabigail/Downloads/lua-aegis-stack/lua-aegis && npx tsx --env-file=.env.local scripts/__store_test_mode_selftest.ts > /tmp/suite___store_test_mode_selftest.txt 2>&1; echo "exit=$?"
```
exit code: 0 — assertions: 22 passed, 0 failed.
preview-token gating, gateway environment detection from credentials, minted-key note tagging. no db account seeded, no residue.

final summary line, verbatim:
```
[ - TEST MODE - ] 22 passed, 0 failed
```

### 5. `__invite_deep_selftest` — pass

command:
```
cd /Users/hillaryabigail/Downloads/lua-aegis-stack/lua-aegis && npx tsx --env-file=.env.local scripts/__invite_deep_selftest.ts > /tmp/suite___invite_deep_selftest.txt 2>&1; echo "exit=$?"
```
exit code: 0 — assertions: 37 passed, 0 failed.
invite attribution, qualify idempotency, points economy, payout/settle/clawback, leaderboard. the `plan: 'free'` account is an inviter, not a store owner, so the marketplace gate does not apply.

final summary line, verbatim:
```
[ - INVITE E2E - ] done: 37 passed, 0 failed
```

cleanup / residue: `[ - INVITE E2E - ] cleanup done`. no residue reported.

### 6. `__referral_reserve_selftest` — pass

command:
```
cd /Users/hillaryabigail/Downloads/lua-aegis-stack/lua-aegis && npx tsx --env-file=.env.local scripts/__referral_reserve_selftest.ts > /tmp/suite___referral_reserve_selftest.txt 2>&1; echo "exit=$?"
```
exit code: 0 — assertions: 11 passed, 0 failed.
referral-credit reserve/release/refund, no double-spend, empty and missing account edges. the `plan: 'free'` account holds referral credit only; no storefront path.

final summary line, verbatim:
```
[ - REF E2E - ] done: 11 passed, 0 failed
```

cleanup / residue: `[ - REF E2E - ] cleanup done`. no residue reported.

### 7. `__ad_bypass_selftest` — pass

command:
```
cd /Users/hillaryabigail/Downloads/lua-aegis-stack/lua-aegis && npx tsx --env-file=.env.local scripts/__ad_bypass_selftest.ts > /tmp/suite___ad_bypass_selftest.txt 2>&1; echo "exit=$?"
```
exit code: 0 — assertions: 22 passed, 0 failed.
session-token reuse, cross-reward splice, network-prefix binding, callback replay, nonce reuse vs honest refresh, rate limit, `=off` footgun refusal, inactive reward, happy path (the run takes ~40s by design). the `plan: 'free'` account owns an ad reward, not a storefront.

final summary line, verbatim:
```
[ - BYPASS - ] 22 passed, 0 failed
```

## notes on execution

- output was redirected to `/tmp/suite_<name>.txt` and read with `cat` after each command returned — never piped through `head`/`tail` (these suites hold keep-alive timers/redis and deadlock on a piped reader).
- no source file was modified. the only file created is this report under `scripts/reports/evidence/`.
- no git state was changed and no `rm` was used.
