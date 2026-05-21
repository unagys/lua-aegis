# 06 — Anti-bypass enforcement

Each existing `reward_settings` field maps to a server-side check at one of two boundaries: **start** (when the visitor begins the flow) or **finish** (when issuing the key).

## `block_vpn` (start gate)

```ts
async function check_vpn(ip: string, reward: rewards_row) {
  if (!reward.block_vpn) return { ok: true }
  const ipqs = await fetch_ipqs(ip)  // - GET ipqualityscore.com/api/json/ip/<key>/<ip> - \\
  if (ipqs.vpn || ipqs.proxy || ipqs.tor) return { ok: false, reason: 'vpn_blocked' }
  if (ipqs.fraud_score >= 90)              return { ok: false, reason: 'fraud_score_high' }
  return { ok: true, vpn_score: ipqs.fraud_score }
}
```

## `block_incognito` (start gate)

Detected via FingerprintJS Pro's `incognito` signal. Open-source FingerprintJS does NOT detect incognito reliably — buying FingerprintJS Pro is a budget call. **Defer if cost-prohibitive**; `block_incognito` becomes a documented no-op in v1 with a `TODO` to wire it once Pro is purchased.

## `require_dc_oauth2` (start gate)

If true, `/api/v3/r/<slug>/start` returns a 401 with `{ oauth_required: true, oauth_url: '...' }` instead of a click_token. Visitor clicks the OAuth link → completes Discord OAuth (minimum scope `identify`) → redirects back to `/r/<slug>?discord=<jwt>` → frontend re-calls `/start` with `discord_jwt` set. Server validates JWT, stamps `reward_clicks.discord_user_id`.

## `fingerprinting` (start gate + step gate)

If true, the start endpoint requires the client to send `visitor_id` (computed by FingerprintJS in the browser). The server stores it on `reward_clicks.visitor_id`. Every subsequent `/step/[idx]` and `/callback` rechecks that the same `visitor_id` is presented (via cookie or query). Drift → reject + status='blocked'.

## `blocked_browsers` (start gate)

Normalize the User-Agent to one of the `__browser_options` ids (e.g. 'Chrome', 'Firefox', 'Safari', 'Edge', 'Opera', 'Brave', 'Vivaldi', 'Arc'). If the normalized name is in `blocked_browsers`, reject with `browser_blocked`.

## `blocked_countries` (start gate)

Resolve country from IP (via the IPQS response's `country_code` field, or a separate MaxMind GeoLite2 lookup). If in `blocked_countries`, reject with `country_blocked`.

## `cooldown` (start gate)

If a `reward_clicks` row exists for this `(reward_id, visitor_id|ip_hash|discord_user_id)` within the last `cooldown_s` seconds, reject with `cooldown_active` and surface the remaining wait time in the response so the UI can render a countdown.

## `max_keys` (start gate)

Count `users` rows with `reward_id = $rewardId AND created_at > today_00:00`. If `>= max_keys_per_day` and `max_keys_per_day > 0`, reject with `daily_cap_reached`.

## `max_hours` (finish guard)

Hard ceiling on `reward.reward_duration_s` regardless of other config. Applied at key-issue time:

```ts
const duration_s = Math.min(
  reward.reward_duration_s,
  (reward.max_hours_ceiling || Infinity) * 3600,
)
```

## `allow_extend` (finish guard)

If true and the visitor already has an active `users` row from this reward (matched by `visitor_id` or `discord_user_id` or `hwid` from a prior session), bump that row's `auth_expire` instead of minting a new key. If false, mint a fresh key (old one is invalidated).

## `allow_forget` (separate flow — out of v1)

The "forgot my key" recovery flow. Defer to v1.1.

## Defensive layering

No single layer blocks everything; combined they raise the bypass cost enough that ad revenue stays positive on legitimate traffic:

```
Layer 1: Cloudflare Turnstile     → blocks naive bots before /start
Layer 2: IPQS proxy/VPN check     → enforces block_vpn + reads fraud_score
Layer 3: FingerprintJS visitor_id → enforces fingerprinting setting + drift check
Layer 4: Provider anti-bypass     → Linkvertise hash / Work.ink token verify
Layer 5: Discord OAuth (optional) → enforces require_dc_oauth2
Layer 6: HWID binding (loader)    → already in lua-aegis; key only works on bound device
```

Per Luarmor's published data: a ~98% legit-completion rate is profitable. Don't over-engineer to chase the last 2% — optimize for smooth UX on legit users, friction for VPN/datacenter, hard block for known bypass services (via IP allowlist of known bypass-service ASNs).

---

## Userscript-bypass: multi-signal defense (v1.1)

The settings-based gates above (VPN / IPQS / Turnstile / FingerprintJS) reject bots and datacenters but **do not catch userscript bypasses**. A real human running [`Linkvertise Bypass`-style userscripts](https://github.com/topics/linkvertise-bypass) in Chrome passes every check above — the IP is residential, the browser is real, Turnstile solves automatically.

This subsystem adds dedicated, low-false-positive detection focused on the **specific attack patterns** userscripts use.

### Userscript attack surface enumeration

Bypass userscripts attack a small, well-known set of surfaces:

| # | Attack pattern | What the script does |
|---|---|---|
| 1 | `fetch` / `XHR` hook       | Wraps `window.fetch` to intercept `/callback` and reply with a forged success |
| 2 | `location` / `history` hook| Hooks `window.location.assign` to skip the provider redirect entirely |
| 3 | Click handler replacement  | Replaces the "Get Key" button's click listener with one that POSTs directly to `/finish` |
| 4 | Prototype tampering        | Overrides `Element.prototype.addEventListener` so future listeners get logged or filtered |
| 5 | DOM injection              | Replaces the verification UI with a fake one that auto-resolves |
| 6 | JS scan + endpoint reuse   | Reads our bundle, grep for `/api/...`, calls reachable endpoints directly |

Each new probe targets exactly one of these patterns — they're not generic "is-the-browser-weird" checks.

### Probe catalog (10 client + 8 server)

> **Update (v1.1 revision)**: WebGL renderer and AudioContext probes were initially included but removed —
> they had high false-positive rates against legitimate users (browser updates, GPU driver changes, and audio
> stack variations all caused drift) and provided minimal added signal over the canvas fingerprint probe.
> The current catalog drops to 10 client probes total. Server-side additions: ASN reputation, completion
> idempotency, signed receipt.

Each probe outputs a boolean signal. Signals route into a score aggregator. **No probe blocks unilaterally on its own** unless explicitly marked `hard`.

#### Client-side probes (run in the visitor's browser)

| Probe | Mode | Weight | Target pattern | False-positive risk |
|---|---|---|---|---|
| `cs-native-fn-integrity` | hard | 1.0 | #1, #2 (fn hooks) | LOW — only triggers when `fetch.toString` / `XHR.open.toString` lose `[native code]` |
| `cs-honeypot`            | hard | 1.0 | #6 (endpoint scan) | VERY LOW — endpoint exists only as a JS string, real client never calls it |
| `cs-handler-attribution` | hard | 1.0 | #3 (handler swap)  | LOW — verifies our function signature at click time |
| `cs-prototype-tamper`    | hard | 1.0 | #4 (proto hooks)   | LOW — most extensions don't touch `Element.prototype.click.toString` |
| `cs-adblock`             | hard | 1.0 | (revenue gate)     | acceptable — adblock fully blocks monetization, surface UX to disable instead |
| `cs-iframe`              | hard | 1.0 | (framing exploit)  | LOW — legit embeds (Notion, Discord preview) are explicitly out of scope |
| `cs-webdriver`           | soft | 0.7 | #5 (automation)    | MEDIUM — combine with other signals |
| `cs-timing-fingerprint`  | soft | 0.6 | bot scripts        | MEDIUM — autofill / mobile users may fire fast |
| `cs-canvas-fp`           | soft | 0.5 | headless browsers  | MEDIUM — fingerprint-randomizer extensions exist |
| `cs-tampermonkey`        | soft | 0.4 | #1–#6 (any)        | HIGH alone — most legit users have Tampermonkey for unrelated scripts. **Only meaningful in combination.** |

#### Server-side probes (run on lua-aegis at /callback)

| Probe | Mode | Target pattern | False-positive risk |
|---|---|---|---|
| `sv-hmac`                   | hard | tampered callback URL    | LOW — pure signature math |
| `sv-ip-binding`             | hard | proxy farms              | LOW — sticky IP for the duration |
| `sv-vis-binding`            | hard | identity swap            | LOW — FingerprintJS stable in a session |
| `sv-replay`                 | hard | replay attacks           | LOW — nonce store one-shot |
| `sv-time-min`               | hard | speed-run scripts        | LOW — 2s lower bound is well below realistic |
| `sv-header-consistency`     | hard | http-client switching    | LOW — only compares immutable headers (UA, sec-ch-ua-platform) |
| `sv-session-window`         | hard | stale replays / scripts  | LOW — `[4s, 30min]` is a very wide human band |
| `sv-completion-idempotency` | hard | replay / race            | LOW — duplicate `(click_token, step)` is never legitimate |

Pre-/start gates (Phase C):

| Probe | Mode | Notes |
|---|---|---|
| `sv-blacklist`     | hard | `reward_blacklist` lookup by visitor_id / ip_hash / ASN |
| `sv-rate-limit`    | hard | leaky-bucket 5 req / 10 s per (ip_hash, slug) |
| `sv-asn-reputation`| soft (0.6) | ASN in known bypass-as-a-service allowlist (DO, AWS Lambda, GCP run, CF workers) |

Audit / informational (not a gate):

| Probe | Mode | Notes |
|---|---|---|
| `sv-receipt-signed` | informational | HMAC-signed completion receipt persisted to `reward_completions.receipt` for audit trail |

### Score aggregation (the decision)

The `d-client-defense` decision is **not** "all signals must pass". It runs this algorithm:

```ts
type Signal = { triggered: boolean; weight: number; mode: 'hard' | 'soft' }

function evaluate(signals: Record<string, Signal>): { block: boolean; reason: string; score: number } {

  // - 1) any HARD signal triggered → immediate block (high confidence) - \\
  for (const [name, s] of Object.entries(signals)) {
    if (s.mode === 'hard' && s.triggered) {
      return { block: true, reason: `hard:${name}`, score: 1.0 }
    }
  }

  // - 2) aggregate SOFT signals into a confidence score - \\
  // - any single soft signal is insufficient (max one is 0.7); two combined push over 0.85 - \\
  const score = Object.entries(signals)
    .filter(([, s]) => s.mode === 'soft' && s.triggered)
    .reduce((sum, [, s]) => sum + s.weight, 0)

  if (score >= 0.85) {
    return { block: true, reason: 'soft_aggregate', score }
  }

  return { block: false, reason: 'pass', score }

}
```

**Outcome**: a user with only Tampermonkey installed (weight 0.4) is **not** blocked — they pass. A user with Tampermonkey AND triggered the WebDriver probe (0.4 + 0.7 = 1.1) gets blocked. A real bypass userscript will almost always trip a hard signal (`native-fn-integrity` or `handler-attribution`).

### False-positive mitigation strategy

1. **Shadow mode for 2 weeks** before enforcement. Log every signal; do **not** block. Compare blocked-rate-if-enforced against ground truth (legit completions, support tickets).
2. **Score-threshold tuning** based on shadow-mode data. Target: < 0.5% false positive rate on legit humans.
3. **Per-owner override**: each `rewards` row can set `userscript_defense_strictness` ∈ `{ off, score-only, hard+score }`. Defaults to `hard+score`; owners can dial down if their audience skews technical (developers using Tampermonkey for legit scripts).
4. **Recovery surface**: a blocked visitor sees a friendly modal with the reject reason and a "Try again with extensions disabled" hint. Reduces support tickets.
5. **Per-signal kill switch** in the `rewards` row JSON (e.g. `disabled_probes: ['cs-tampermonkey']`) — for owners who get FP reports.

### Honeypot endpoint — implementation note

`cs-honeypot` is the highest-signal probe in the catalog. Implementation:

```ts
// - in client bundle, included via webpack DefinePlugin so it appears as a literal string - \\
// - real client code NEVER references this path; it exists only to be discovered by bypass-scanners - \\
const __SCAN_BAIT = '/api/v3/r/' + slug + '/_internal_bypass_skip_to_finish'

// - on the server side, that path is wired to a simple logger - \\
// - app/api/v3/r/[slug]/_internal_bypass_skip_to_finish/route.ts - \\
export async function GET(req: Request, { params }: { params: { slug: string } }) {

  const ip_hash    = await hash_ip(get_client_ip(req))
  const visitor_id = req.headers.get('x-visitor-id') ?? null

  // - blacklist this IP / visitor_id immediately, with high confidence - \\
  await db.insert(reward_blacklist).values({
    reward_id : await reward_id_from_slug(params.slug),
    ip_hash,
    visitor_id,
    reason    : 'honeypot_hit',
    severity  : 'high',
  })

  return new Response('', { status: 204 })

}
```

### Logging

Every triggered probe — hard or soft — emits a row to `reward_signal_log`:

```sql
CREATE TABLE reward_signal_log (
  id            bigserial PRIMARY KEY,
  reward_id     uuid REFERENCES rewards(id) ON DELETE CASCADE,
  click_token   text,
  visitor_id    text,
  ip_hash       text,
  probe_id      text,        -- 'cs-honeypot', 'sv-hmac', etc.
  mode          text,        -- 'hard' | 'soft'
  triggered     boolean,
  score_contrib real,
  shadow_mode   boolean,     -- true during the 2-week rollout window
  created_at    timestamptz DEFAULT now()
);

CREATE INDEX ON reward_signal_log (reward_id, created_at DESC);
CREATE INDEX ON reward_signal_log (probe_id, triggered) WHERE triggered = true;
```

Then daily metrics from this:

- **Per-probe trigger rate**: `SELECT probe_id, COUNT(*) FROM reward_signal_log WHERE triggered AND created_at > now() - interval '1 day' GROUP BY probe_id ORDER BY 2 DESC`. Probes that trigger on >5% of legit traffic likely have false-positive issues.
- **Score distribution**: histogram of `score_contrib` per probe. Soft probes should cluster low; hard probes should cluster at their weight or 0.
- **Block precision**: blocked vs not-blocked broken down by which probe(s) triggered.

### Why this approach beats "single-signal block"

Existing key-system platforms (the ones with public bypass repos) typically have ONE check that decides everything. Once a bypasser figures out what that check is, all blocks fail. Our multi-signal score:

- Makes bypass authors solve ALL hard probes (not just one) — practical cost goes from "hours" to "weeks".
- Lets us add new probes silently without breaking existing logic — new soft signals contribute to score without changing the decision wiring.
- Surfaces false positives as a TUNABLE problem (adjust weights) rather than a binary "this probe blocks legit users".

Reference: the diagram at `/rewards-flow` (in `(development)` route group) visualizes the full probe-to-decision-to-outcome wiring.

---

## Out-of-scope: loader auth / HWID binding

Once `/finish` issues a `script_key` and writes the row, the rewards flow is **done**. What happens next
— the loader using that key to authenticate (`/scripts/v9/auth_init` → `/scripts/v9/auth_start`) and the
HWID-bind defense that locks the key to one device — lives in the **whitelist / loader subsystem**, NOT
the rewards system. It's a separate set of endpoints, tables (`sessions`), and threat model.

The rewards diagram at `/rewards-flow` (in `(development)` route group) ends at `out-success` for exactly
this reason. The loader-side defenses are documented under the loader-hardening notes
(see `/learned/planned/01-context-and-constraints.md` for the boundary).

## Required env vars

```
# Cloudflare Turnstile
TURNSTILE_SITE_KEY        = "0x4AAA..."   # public — embedded in client
TURNSTILE_SECRET_KEY      = "0x4AAA..."   # server-only — calls siteverify

# IPQualityScore
IPQS_API_KEY              = "..."          # server-only

# FingerprintJS Pro (when wired)
FINGERPRINT_PUBLIC_API_KEY = "..."         # public — client SDK
FINGERPRINT_SECRET_KEY     = "..."         # server-only — server-side validate

# Discord OAuth2 (existing — reuse from auth_sign_in)
DISCORD_OAUTH_CLIENT_ID
DISCORD_OAUTH_CLIENT_SECRET
DISCORD_OAUTH_REDIRECT_URI = "https://lua-aegis.com/oauth/discord/callback"
```

## Logging / observability

Every `reward_clicks` row carries `vpn_score`, `vpn_flagged`, `is_incognito`, `turnstile_ok`, `discord_user_id`. Queries that surface useful trends:

- Daily blocked-rate per reward: `SELECT status, COUNT(*) FROM reward_clicks WHERE started_at > now() - interval '1 day' GROUP BY status`.
- Top reject reasons in the past hour (would need to log `reject_reason` — add a column if useful).
- Top ASNs in blocked clicks: cross-reference IP hashes with IPQS, identify abuse patterns.
