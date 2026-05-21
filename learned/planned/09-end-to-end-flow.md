# 09 — End-to-end ad-locker flow (frame by frame)

What every actor does at every step. This is the **canonical reference** when implementing the public flow controllers and debugging "why didn't this user get a key?" tickets in production.

## Actors

| Actor | Role |
|---|---|
| **Visitor** | The end-user (Roblox script user) trying to earn a key. |
| **Browser** | Their browser tab. Holds Turnstile widget + FingerprintJS SDK + state in URL. |
| **lua-aegis** | Our backend at `lua-aegis.com/r/<slug>` + `/api/v3/r/<slug>/*`. |
| **Provider** | Linkvertise / Work.ink / Lootlabs — third-party ad gateway. |
| **IPQS** | IPQualityScore proxy/VPN detection API. |
| **Cloudflare** | Turnstile CAPTCHA verifier. |
| **Discord OAuth2** | Identity provider when `require_dc_oauth2=true`. |

## Sequence diagram (happy path, 3-checkpoint reward)

```
Visitor          Browser          lua-aegis         IPQS    Cloudflare   Provider 1   Provider 2   Provider 3
   │                │                  │              │          │             │            │            │
   │  click "Get Key"                                                                                      │
   ├───────────────►│                                                                                      │
   │                │  GET /r/<slug>                                                                       │
   │                ├─────────────────►│                                                                   │
   │                │  HTML+JS:        │                                                                   │
   │                │  • render chain UI                                                                   │
   │                │  • load Turnstile widget                                                             │
   │                │  • init FingerprintJS                                                                │
   │                │◄─────────────────┤                                                                   │
   │                │                                                                                      │
   │                │  computes visitor_id (FingerprintJS)                                                 │
   │                │  user solves Turnstile (invisible) → cf-turnstile-response token                     │
   │                │                                                                                      │
   │                │  POST /api/v3/r/<slug>/start                                                         │
   │                │  body: { turnstile_token, visitor_id, browser, device_tab_type }                     │
   │                ├─────────────────►│                                                                   │
   │                │                  │  POST .../siteverify                                              │
   │                │                  ├──────────────────────►│                                          │
   │                │                  │◄ success=true ────────┤                                          │
   │                │                  │                                                                   │
   │                │                  │  GET ipqualityscore.com/api/json/ip/...                          │
   │                │                  ├─────────────►│                                                   │
   │                │                  │◄ fraud_score=12, vpn=false ───┤                                  │
   │                │                  │                                                                   │
   │                │                  │  enforce: blocked_browsers/countries, max_keys, cooldown, blacklist
   │                │                  │  if any fails → 4xx with reason                                   │
   │                │                  │                                                                   │
   │                │                  │  INSERT reward_clicks ('in_progress')                             │
   │                │                  │                                                                   │
   │                │  200 { click_token, step_url='/api/v3/r/<slug>/step/1?ct=...' }                      │
   │                │◄─────────────────┤                                                                   │
   │                │                                                                                      │
   │                │  window.location = step_url                                                          │
   │                ├─────────────────►│                                                                   │
   │                │                  │  fetch reward + checkpoint at position=1                          │
   │                │                  │  fetch credential.config                                          │
   │                │                  │  adapter.build_redirect_url() = "https://linkvertise.com/.../abc" │
   │                │  302 → linkvertise URL                                                               │
   │                │◄─────────────────┤                                                                   │
   │                │                                                                                      │
   │                │  GET linkvertise.com/.../abc                                                         │
   │                ├──────────────────────────────────────────────────►│                                  │
   │                │  [linkvertise UI: "Watch ad to continue"]         │                                  │
   │                │◄──────────────────────────────────────────────────┤                                  │
   │                │                                                                                      │
   │  watches ad, clicks Continue                                                                          │
   ├───────────────►│                                                                                      │
   │                │                                  [ad served, hash generated server-side]            │
   │                │  302 → our /callback?ct=...&step=1&hash=<64hex>   │                                  │
   │                │◄──────────────────────────────────────────────────┤                                  │
   │                │                                                                                      │
   │                │  GET /api/v3/r/<slug>/callback?ct=...&step=1&hash=...                                │
   │                ├─────────────────►│                                                                   │
   │                │                  │  verify (visitor_id, ip_hash) tuple matches reward_clicks         │
   │                │                  │                                                                   │
   │                │                  │  POST publisher.linkvertise.com/api/v1/anti_bypassing            │
   │                │                  │       ?token=<auth>&hash=<hash>                                   │
   │                │                  ├──────────────────────────────────────────────►│                  │
   │                │                  │◄ "TRUE" (hash deleted, valid) ────────────────┤                  │
   │                │                  │                                                                   │
   │                │                  │  INSERT reward_completions (click_id, checkpoint_id=1, hash)      │
   │                │                  │  → step 2 exists; 302 → /api/v3/r/<slug>/step/2?ct=...           │
   │                │  302                                                                                 │
   │                │◄─────────────────┤                                                                   │
   │                │                                                                                      │
   │                │  GET /step/2 → 302 → work.ink URL                                                    │
   │                ├──────────────────────────────────────────────────────────────►│                     │
   │                │  [work.ink UI]                                                 │                     │
   │                │  user clicks through                                                                 │
   │                │  302 → our /callback?ct=...&step=2&hash=<uuid>                 │                     │
   │                │◄──────────────────────────────────────────────────────────────┤                     │
   │                │                                                                                      │
   │                │  GET /callback?ct=...&step=2&hash=...                                                │
   │                ├─────────────────►│                                                                   │
   │                │                  │  GET work.ink/_api/v2/token/isValid/<uuid>?deleteToken=1          │
   │                │                  ├───────────────────────────────────────────────────►│             │
   │                │                  │◄ {"valid": true, "deleted": true, "info": {...}} ┤             │
   │                │                  │  INSERT reward_completions (..., checkpoint_id=2)                 │
   │                │                  │  → step 3 exists; 302 → /step/3                                   │
   │                │  302                                                                                 │
   │                │◄─────────────────┤                                                                   │
   │                │                                                                                      │
   │                │  GET /step/3 → 302 → lootlabs URL                                                    │
   │                ├──────────────────────────────────────────────────────────────────────────────►│     │
   │                │  [lootlabs UI]                                                                 │     │
   │                │  user clicks through                                                                 │
   │                │  302 → our /callback?ct=...&step=3&hash=<encrypted>                            │     │
   │                │◄──────────────────────────────────────────────────────────────────────────────┤     │
   │                │                                                                                      │
   │                │  GET /callback?ct=...&step=3&hash=...                                                │
   │                ├─────────────────►│                                                                   │
   │                │                  │  adapter validates encrypted token format                         │
   │                │                  │  INSERT reward_completions (..., checkpoint_id=3)                 │
   │                │                  │  → no more steps; 302 → /r/<slug>/done?ct=...                     │
   │                │  302                                                                                 │
   │                │◄─────────────────┤                                                                   │
   │                │                                                                                      │
   │                │  GET /r/<slug>/done?ct=...                                                           │
   │                ├─────────────────►│                                                                   │
   │                │  HTML+JS:        │                                                                   │
   │                │  • POST /api/v3/r/<slug>/finish {click_token}                                        │
   │                │                  │                                                                   │
   │                │                  │  verify all completions present                                   │
   │                │                  │  generate script_key (32 alnum)                                   │
   │                │                  │  INSERT users (project_id, user_key=script_key, auth_expire, reward_id)
   │                │                  │  UPDATE reward_clicks SET status='completed', finished_at=now()  │
   │                │                  │                                                                   │
   │                │  200 { script_key: "aB3...32", expires_at: <unix> }                                  │
   │                │◄─────────────────┤                                                                   │
   │                │  render key + copy button + countdown                                                │
   │                │                                                                                      │
   │  copies key, pastes in executor                                                                       │
   ├───────────────►│                                                                                      │
   │                │  user runs loader → loader calls /api/v9/auth/init with script_key → SUCCESS         │
```

## Failure-path branches

### A. Turnstile fails

`/start` returns 400 with `{ error: 'captcha_failed' }`. Browser shows "Please verify you're human" + re-renders widget. No `reward_clicks` row created.

### B. IPQS flags as VPN (and `block_vpn=true`)

`/start` returns 403 with `{ error: 'vpn_blocked' }`. UI shows "VPN/proxy detected — please disable to continue." `reward_clicks` row inserted with `status='blocked'`, `vpn_flagged=true`, `vpn_score`. **Counts toward analytics.blacklisted.**

### C. Visitor on a blocked browser (e.g. owner set `blocked_browsers=['Brave']`)

`/start` returns 403 with `{ error: 'browser_blocked', allowed_browsers: [...] }`. UI lists allowed browsers. `reward_clicks` row inserted with status='blocked'.

### D. Cooldown active

`/start` returns 429 with `{ error: 'cooldown_active', remaining_seconds: 1432 }`. UI shows countdown.

### E. Daily cap reached (`max_keys_per_day`)

`/start` returns 429 with `{ error: 'daily_cap_reached' }`. UI shows "Daily limit reached. Try again tomorrow."

### F. Visitor blacklisted

`/start` returns 403 with `{ error: 'blacklisted' }`. UI shows "Access denied." No reason exposed (don't leak the rule that caught them).

### G. Provider verify returns FALSE (bypass attempt)

`/callback` updates `reward_clicks.status='blocked'`. 302 to `/r/<slug>/blocked?ct=...` page which says "Bypass attempt detected. Please complete the ad without using extensions." This is the strongest user-facing signal that we caught them — most legit users never see this.

### H. Provider is down / 5xx

`/callback` catches the fetch error. **Don't mark click as blocked** — this is our infra problem, not user fault. Return 503 with `{ error: 'provider_unavailable', retry_in: 30 }`. UI shows "Linkvertise is having issues — wait 30s and try again." `reward_clicks` stays in `in_progress`. Retry idempotent because the hash hasn't been consumed yet (Linkvertise's 10s window won't have elapsed but on retry their service is up).

### I. Tuple drift (visitor_id or ip_hash differs from start)

`/callback` rejects. `reward_clicks.status='blocked'`. UI shows "Session expired or tampered. Please start over." Common cause: user's IP rotated mid-flow (mobile data → wifi). Less common: they shared the URL with someone else to complete.

### J. User abandons (no callback within 30 min)

Cron sweeps `reward_clicks WHERE status='in_progress' AND started_at < now() - interval '30 min'` and sets `status='abandoned'`. Counts toward `analytics.canceled`.

### K. Linkvertise hash is `FALSE` (replay or 10s elapsed)

`/callback` gets `FALSE` from publisher.linkvertise.com → reject the same as G. UI shows "Verification expired. Please complete the ad freshly."

## Idempotency guarantees

| Endpoint | Idempotent | How |
|---|---|---|
| `/start` | No — creates a `reward_clicks` row each call | Client must not retry on success. On failure, safe to retry (no row yet). |
| `/step/[idx]` | Yes — pure dispatch | Returns same 302 URL for same (slug, idx, ct). No DB write. |
| `/callback` | Yes within a click | `UNIQUE (click_id, checkpoint_id)` on `reward_completions` makes double-call a no-op + 302 to next step. |
| `/finish` | Yes | Issues key only on first success; subsequent calls return the same key (look up by `reward_click_id`). |

## Timing budgets

| Step | Server budget | Notes |
|---|---|---|
| `/start` | < 500ms | Includes Turnstile siteverify (200ms typical) + IPQS lookup (150ms) + DB insert. |
| `/step/[idx]` | < 100ms | Read-only; just dispatch. |
| `/callback` | **< 5s** | **Critical**: Linkvertise hash dies at 10s. Budget 5s for our work + 5s buffer for network. |
| `/finish` | < 1s | DB INSERT + UPDATE in transaction. |

Add SLO alerts if p95 latency on `/callback` exceeds 3s — that's the failure-imminent threshold.

## Wire format summary

| Path | Method | Critical query/body fields |
|---|---|---|
| `/r/<slug>` | GET | (HTML page; no params) |
| `/api/v3/r/<slug>/bootstrap` | GET | (none) |
| `/api/v3/r/<slug>/start` | POST | `{ turnstile_token, visitor_id, browser, device_tab_type, discord_jwt? }` |
| `/api/v3/r/<slug>/step/[idx]` | GET | `?ct=<click_token>` |
| `/api/v3/r/<slug>/callback` | GET | `?ct=<click_token>&step=<n>&hash=<provider_hash>` |
| `/api/v3/r/<slug>/finish` | POST | `{ click_token }` |
| `/r/<slug>/done` | GET | `?ct=<click_token>` |
| `/r/<slug>/blocked` | GET | `?ct=<click_token>` |
