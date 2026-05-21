# 14 — Testing strategy

How to QA the rewards system without:
- Burning real ad impressions (= wasting provider budget).
- Getting our Linkvertise/Work.ink/Lootlabs accounts flagged as test traffic.
- Triggering owner-facing alerts on every dev iteration.

---

## Test environments

### `local` (dev laptop)
- `NODE_ENV=development`, Supabase local instance OR shared dev project.
- Provider adapters use **mock-mode**: see "Mock providers" below.
- `IPQS_API_KEY` unset → IPQS fail-open path exercised.
- `TURNSTILE_SITE_KEY` = Cloudflare's documented test sitekey (always passes).
- `TURNSTILE_SECRET_KEY` = Cloudflare's documented test secret (always validates).

### `staging` (preview deployment)
- Real providers, real Cloudflare, real IPQS.
- BUT use **dedicated test provider credentials** — not the production owner's keys.
- Limit to internal team via IP allowlist (`__public_paths` matcher gated by a feature flag).
- Run end-to-end smoke tests here.

### `production`
- Full real-world traffic.
- Feature-flag-gated rollout per owner (`rewards_enabled` boolean on `accounts`).

---

## Mock provider mode (local dev)

Adapters check `process.env.NODE_ENV === 'development'` and short-circuit:

```ts
export const linkvertise: ProviderAdapter = {
  id: 'linkvertise',

  build_redirect_url(cp, click_token, config) {
    if (process.env.NODE_ENV === 'development') {
      // - skip real linkvertise; redirect straight to our callback with a mock hash - \\
      return `/api/v3/r/${cp.reward_slug}/callback`
           + `?ct=${click_token}&step=${cp.position}&hash=MOCK_HASH_${click_token}`
    }
    return cp.url
  },

  async verify_completion(click_token, returned_hash, config) {
    if (process.env.NODE_ENV === 'development') {
      // - accept any hash that starts with MOCK_HASH_ — simulates a successful ad watch - \\
      return returned_hash.startsWith('MOCK_HASH_')
    }
    // ...real implementation...
  },
}
```

Result: in dev, clicking "Continue" on the landing page completes a checkpoint **instantly** without hitting Linkvertise at all. Devs can iterate on the flow in 5 seconds per cycle.

**Toggle for negative paths**: env `MOCK_PROVIDER_FAIL=linkvertise` makes that adapter return false. Test the bypass-detected UX path.

---

## E2E test plan

### Happy path
1. Set up reward "TestFlow" with 2 checkpoints (Linkvertise + Work.ink) using test credentials.
2. Visit `/r/test-flow` in headed browser.
3. Verify Turnstile widget renders + auto-passes (dev sitekey).
4. Click "Continue."
5. Verify 302 chain → finish page → `script_key` displayed.
6. Verify `users` row inserted with correct `reward_id`, `auth_expire`.

### Negative paths

| Scenario | How to trigger | Expected result |
|---|---|---|
| VPN blocked | Set `block_vpn=true`, hit `/start` from a known-VPN IP (use Mullvad or similar) | 403 `vpn_blocked` |
| Browser blocked | Set `blocked_browsers=['Chrome']`, hit from Chrome | 403 `browser_blocked` |
| Country blocked | Set `blocked_countries=['US']`, hit from a US IP | 403 `country_blocked` |
| Cooldown active | Complete flow once, immediately retry | 429 `cooldown_active` with correct remaining seconds |
| Daily cap | Set `max_keys_per_day=1`, complete twice in a day | 2nd attempt → 429 `daily_cap_reached` |
| Tampered click_token | Manually edit `?ct=` param to garbage | 404 from `/step/[idx]` |
| IP drift | Complete `/start` from IP A, hit `/callback` from IP B | reject + `reward_clicks.status='blocked'` |
| Provider FALSE | Use `MOCK_PROVIDER_FAIL=linkvertise`, complete flow | `/callback` redirects to `/r/<slug>/blocked` |
| Provider 5xx | Block outbound traffic to `publisher.linkvertise.com` temporarily | `/callback` returns 503; click stays in_progress |
| Discord OAuth required | `require_dc_oauth2=true`, hit `/start` without `discord_jwt` | 401 with `oauth_url` |

### Concurrency / race tests

| Scenario | How to trigger | Expected |
|---|---|---|
| Double `/finish` | POST `/finish` twice with same `click_token` | Both return same key (idempotent) |
| Double `/callback` for same step | Replay the callback URL | Second is a no-op (UNIQUE constraint on `reward_completions`) |
| Activate-while-deactivating | Two concurrent `/activate` calls on different rewards in same project | Exactly one succeeds (UNIQUE partial index); other gets retry-able error |

---

## Load testing

Use `k6` or `artillery`. Targets:

| Endpoint | Target throughput | Justification |
|---|---|---|
| `/start` | 50 req/s sustained | Realistic peak; includes IPQS + Turnstile + DB write |
| `/callback` | 50 req/s sustained | Same volume; includes outbound provider call |
| `/finish` | 25 req/s sustained | Half the volume (since some never finish) |

**Acceptance criteria:**
- `/start` p95 < 800ms
- `/callback` p95 < 4s (mocked provider) — with real Linkvertise, allow up to 5s
- `/finish` p95 < 600ms
- 0 errors at target throughput
- DB connection pool not exhausted

**Tools:** [k6.io](https://k6.io). Script template:

```js
import http from 'k6/http'
import { sleep } from 'k6'

export const options = { vus: 50, duration: '5m' }

export default function () {
  const start = http.post(
    'https://staging.lua-aegis.com/api/v3/r/load-test/start',
    JSON.stringify({
      turnstile_token : 'XXXX.DUMMY',  // - test sitekey accepts any token - \\
      visitor_id      : `load-${Math.random()}`,
      browser         : 'Chrome',
      device_tab_type : 'desktop',
    }),
    { headers: { 'Content-Type': 'application/json' } },
  )
  const { click_token } = start.json()

  http.get(`https://staging.lua-aegis.com/api/v3/r/load-test/step/1?ct=${click_token}`)
  http.get(`https://staging.lua-aegis.com/api/v3/r/load-test/callback?ct=${click_token}&step=1&hash=MOCK_HASH_${click_token}`)
  http.post('https://staging.lua-aegis.com/api/v3/r/load-test/finish', JSON.stringify({ click_token }))
  sleep(0.5)
}
```

---

## Provider sandbox status

| Provider | Sandbox available? | If yes, how |
|---|---|---|
| Linkvertise | **No public sandbox** | Create a real account; use test campaigns. Be careful of fraud detection. |
| Work.ink | **Limited** | Their dev dashboard has a "Test Mode" toggle (per their docs). Use for end-to-end QA. |
| Lootlabs | **No** | Use a real account; `/api/public/url_encryptor` is essentially free to call. |
| Cloudflare Turnstile | **Yes** | Documented test sitekeys: `1x00000000000000000000AA` (always passes), `2x00000000000000000000AB` (always fails). |
| IPQS | **Limited** | Free tier provides 5000 test lookups. Mock the response in unit tests. |

---

## Unit test coverage targets

Focus tests on:

1. **`verify_completion` adapters** — given a known good/bad hash + valid/invalid token, returns expected boolean. Mock `fetch`.
2. **Cooldown calculation** — given a `reward_clicks` row from N seconds ago, the cooldown gate returns correct remaining_seconds.
3. **Browser normalization** — given various UA strings, returns canonical browser name from `__browser_options`.
4. **HMAC verification** (when shop webhooks ship) — known-good signature passes; off-by-one byte fails.
5. **The state machine** — given a click in each status, transitions correctly.

Aim for ≥80% line coverage on `core/integrations/rewards/` and `controller/v3/rewards/`.

---

## Synthetic monitoring (prod)

Run every 5 min from a serverless cron (Railway scheduled job):

1. Hit `/api/v3/r/synthetic-flow/start` with test credentials (a hidden reward not visible to real users).
2. Walk through all 3 steps with mocked hashes (the synthetic reward uses mock adapters).
3. Hit `/finish`.
4. Verify the key was issued in < 5s end-to-end.
5. Page on-call if 3 consecutive failures.

This catches the "everything looks fine but the end-to-end flow is broken" silent regression class.

---

## Bypass-tool red-teaming

Before launch, internally try to bypass the system using:

1. **bypass.tools** (public bypass site) — paste our `/r/<slug>` URL → see if their service can complete it.
2. **Headless Chrome with auto-clicker** — Puppeteer script that clicks Linkvertise's Continue button without watching the ad.
3. **Tampermonkey "Linkvertise Bypass" userscripts** — install one of the public ones, navigate to `/r/<slug>`.
4. **VPN rotation** — 10 different VPN exits, claim 10 keys.

For each, verify:
- The attempt is blocked (status='blocked' in DB).
- The user-facing reason is reasonable (not "you got caught"; just "verification failed").
- The IP/visitor_id/ASN gets added to our analytics so we can later batch-blacklist.

Don't ship rewards until all 4 are caught at our gate.
