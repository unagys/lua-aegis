# 12 — Monitoring & alerting

What to instrument. What metrics to expose. When to page.

---

## Instrumentation points

Every endpoint in the public flow emits structured log lines. Use [`@core/logger`](../../lua-aegis/core/logger) pattern (same as existing controllers).

### `/start`

```ts
console.log('[ - REWARDS START - ]', JSON.stringify({
  reward_id    : reward.id,
  slug         : slug,
  click_token  : click.click_token,
  visitor_id   : click.visitor_id,
  country_code : click.country_code,
  vpn_score    : click.vpn_score,
  turnstile_ok : click.turnstile_ok,
  result       : 'ok' | 'rejected_vpn' | 'rejected_captcha' | 'rejected_cooldown' | ...
  latency_ms   : t_end - t_start,
}))
```

### `/step/[idx]`

```ts
console.log('[ - REWARDS STEP - ]', JSON.stringify({
  reward_id   : reward.id,
  click_token : ct,
  step        : idx,
  provider    : cp.provider,
  redirect_to : '<host>',  // - domain only, no full URL with hash - \\
  latency_ms  : ...,
}))
```

### `/callback`

```ts
console.log('[ - REWARDS CALLBACK - ]', JSON.stringify({
  reward_id     : reward.id,
  click_token   : ct,
  step          : step,
  provider      : cp.provider,
  result        : 'verified' | 'verify_failed' | 'provider_unavailable' | 'ip_drift' | ...
  verify_ms     : provider_call_duration_ms,
  total_ms      : t_end - t_start,
}))
```

### `/finish`

```ts
console.log('[ - REWARDS FINISH - ]', JSON.stringify({
  reward_id   : reward.id,
  click_id    : click.id,
  user_id     : user.id,
  script_key  : '<redacted>',  // - never log keys verbatim - \\
  expires_at  : user.auth_expire,
  duration_s  : (Date.now()/1000) - click.started_at,  // - total flow time - \\
}))
```

---

## Key metrics (Prometheus-style labels)

### Volume

- `rewards_start_total{reward_id, result}` — counter, increments per `/start` call
- `rewards_callback_total{reward_id, provider, result}` — counter
- `rewards_finish_total{reward_id, result}` — counter
- `rewards_completion_rate{reward_id}` — gauge, `finish / start` over rolling 1h window

### Latency

- `rewards_start_latency_seconds{reward_id}` — histogram
- `rewards_callback_latency_seconds{reward_id, provider}` — histogram (CRITICAL — Linkvertise's 10s window)
- `rewards_finish_latency_seconds` — histogram
- `provider_verify_latency_seconds{provider}` — histogram (the outbound call only)

### Abuse signals

- `rewards_blocked_total{reward_id, reason}` — counter; reasons: `vpn`, `country`, `browser`, `cooldown`, `daily_cap`, `blacklist`, `verify_fail`, `ip_drift`, `tampered`
- `rewards_abandoned_total{reward_id}` — counter; rolled up by cron sweep

### Provider health

- `provider_verify_errors_total{provider, kind}` — counter; kinds: `5xx`, `4xx`, `timeout`, `invalid_token`
- `provider_circuit_open{provider}` — gauge (0 or 1); set to 1 when error rate > threshold

### Quota / budget

- `ipqs_credits_remaining` — gauge (scrape from IPQS dashboard or response header)
- `turnstile_quota_remaining` — gauge (scrape from Cloudflare API)

---

## Dashboard layout (suggested)

### Top row — health-at-a-glance

```
┌─ Completion rate ─┐ ┌─ p95 callback latency ─┐ ┌─ Provider error rate ─┐ ┌─ Active flows ─┐
│  87.3%            │ │  1.2s                  │ │  Linkvertise: 2.1%    │ │  142           │
│  (24h)            │ │  (1h, callback only)   │ │  Work.ink: 0.8%       │ │  in_progress   │
│  ▲ +2.1% vs yesterday│ │  ▼ -0.3s vs hour ago │ │  Lootlabs: 5.7% 🟡    │ │                │
└───────────────────┘ └────────────────────────┘ └───────────────────────┘ └────────────────┘
```

### Middle row — funnels per reward

```
Reward: "Default" (slug: default-flow)
┌─ Funnel (24h) ────────────────────────────────────────────────────────────┐
│  starts  4,231                                                            │
│  step 1  ████████████████████ 95.2%  (-4.8% Turnstile/IPQS rejection)     │
│  step 2  ███████████████████ 91.4%   (-3.8% Linkvertise verify fails)     │
│  step 3  ██████████████████  89.1%   (-2.3% Work.ink verify fails)        │
│  finish  █████████████████   85.7%   (-3.4% abandoned at done page)       │
└────────────────────────────────────────────────────────────────────────────┘
```

### Bottom row — provider latency / error timeline

Stacked line chart: `provider_verify_latency_seconds` over 24h, one line per provider. Spikes = trouble.

---

## Alerts (rules)

### Critical (page on-call)

```yaml
- name: rewards_callback_latency_high
  expr: histogram_quantile(0.95, rewards_callback_latency_seconds) > 6
  for: 5m
  severity: critical
  message: "p95 /callback latency > 6s — Linkvertise hash window at risk"

- name: rewards_finish_5xx
  expr: rate(rewards_finish_total{result="5xx"}[5m]) > 0.05
  for: 5m
  severity: critical
  message: "Keys failing to mint at /finish — investigate DB"

- name: provider_completely_down
  expr: rate(provider_verify_errors_total{kind="5xx"}[5m]) > 5
  for: 5m
  severity: critical
  message: "Provider {{provider}} returning 5xx — check status page"
```

### Warning (Slack/Discord notify)

```yaml
- name: completion_rate_drop
  expr: rewards_completion_rate < 0.7
  for: 30m
  severity: warning
  message: "Completion rate < 70% for 30 min — UX or provider issue"

- name: blocked_rate_high
  expr: rate(rewards_blocked_total[10m]) / rate(rewards_start_total[10m]) > 0.4
  for: 10m
  severity: warning
  message: "40%+ of clicks blocked — possible attack or misconfig"

- name: ipqs_credits_low
  expr: ipqs_credits_remaining / ipqs_credits_total < 0.1
  for: 1h
  severity: warning
  message: "IPQS quota below 10% — upgrade or wait for monthly reset"
```

### Info (log-only)

```yaml
- name: per_reward_blocked_spike
  expr: rate(rewards_blocked_total{reward_id="X"}[5m]) > 10
  severity: info
  message: "Reward {{reward_id}} blocking 10+/min — owner may want to know"
```

---

## Owner-facing observability

Each owner gets a per-reward analytics dashboard (the existing `rewards/page.tsx` — see file 07). On top of that, surface in the admin UI:

### Real-time activity feed (last 24h, paginated)

```
┌─ Reward "Default" — Live Activity ────────────────────────────────────────┐
│ 10:32:11  ✓ completed   US/Desktop/Chrome    flow took 3m 12s             │
│ 10:31:54  ✓ completed   GB/Mobile/Safari     flow took 4m 02s             │
│ 10:31:30  ✗ blocked     US/Desktop/Chrome    vpn_blocked                  │
│ 10:31:12  ⊘ abandoned   IN/Mobile/Chrome     at step 2                    │
│ 10:30:55  ✓ completed   DE/Desktop/Firefox   flow took 2m 58s             │
└────────────────────────────────────────────────────────────────────────────┘
```

Source: `SELECT * FROM reward_clicks WHERE reward_id=$X ORDER BY started_at DESC LIMIT 20`.

### Reasoned rejections

Pie chart of `rewards_blocked_total{reason}` per reward — owner sees which anti-bypass rule is firing most. Helps them tune settings.

### Provider earnings (when stats APIs available)

Pull from `creators.lootlabs.gg/api/public/reports`, Linkvertise dashboard scraping (no public API), Work.ink stats API. Surface in admin UI as "Estimated last 7 days: $X". Don't promise accuracy — providers can revise figures days later (impressions audit).

---

## Log retention

| Log type | Retention | Where |
|---|---|---|
| Structured `REWARDS *` logs | 30 days | Cloudwatch / Loki / Datadog |
| `reward_clicks` rows | Forever | Postgres (the source of truth) |
| `reward_completions` rows | Forever | Postgres |
| `reward_analytics_daily` | Forever | Postgres (small, daily rollup) |
| `reward_webhook_events` (when added) | 90 days | Postgres |

Beyond 30 days, raw structured logs are deleted. Anything that matters long-term must be persisted to Postgres before that window.

---

## Privacy / PII in logs

Be careful what we log:

| Field | OK to log? |
|---|---|
| `reward_id`, `click_token`, `slug` | Yes |
| `country_code`, `browser`, `device_tab_type` | Yes (coarse) |
| `vpn_score`, `fraud_score` | Yes |
| `visitor_id` (FingerprintJS) | Yes (one-way hash) |
| `ip_hash` (already hashed) | Yes |
| **Raw IP** | **No** — already hashed at insertion |
| **Discord user_id** | Yes (Discord IDs are not PII per Discord ToS) |
| **`script_key`** | **NO — NEVER LOG VERBATIM** |
| `user.discord_username` | Discord-OAuth users explicitly consented; OK to log |
| Provider's `returned_hash` | Yes (it's already been consumed; no replay risk) |
| `raw_response` from provider | Yes (no PII in those responses) |
