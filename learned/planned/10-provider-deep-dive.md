# 10 — Provider deep-dive (operational specs)

Per-provider details we need for production. CPM numbers / payout schedules / minimum thresholds matter for the **owner-facing dashboard** ("expected earnings") and for **support tickets** ("why didn't I get paid yet?"). Edge cases matter for the **engineering team** debugging weird verify failures.

---

## Linkvertise

**Domain:** `linkvertise.com`, dashboard `publisher.linkvertise.com`
**Adapter:** `core/integrations/rewards/providers/linkvertise.ts`
**Verify endpoint:** `POST publisher.linkvertise.com/api/v1/anti_bypassing?token=<auth>&hash=<hash>`

### CPM economics

- **Public claim:** "up to $70 per 1000 views" — only for top-tier US/UK/CA/DE traffic.
- **Realistic average:** **$5–$15 CPM** depending on geo + traffic quality.
- **Tier breakdown** (community-observed):
  - US / Canada / UK / Germany / Australia: $10–$20
  - Western Europe (FR/IT/ES/NL): $5–$10
  - Eastern Europe / Latin America: $2–$5
  - SE Asia / Africa / Middle East: $0.50–$2

### Payouts

- **Min payout:** $10
- **Schedule:** Twice per month (~1st and 15th)
- **Methods:** PayPal, bank transfer, wire, check, debit/Mastercard
- **Limit:** 3 free sessions per user per day (Linkvertise's own anti-abuse — affects how many checkpoints we can chain with the same Linkvertise account)

### Edge cases / known issues

1. **Hash window is 10s, NOT documented as configurable** — must consume `?hash=` fast. Slow middleware in our `/callback` will cause silent FALSE responses.
2. **Anti-bypass is per-publisher-account, not per-link** — enabling it affects ALL links. Owners must understand this before flipping the switch.
3. **Target-links only** — paste-links DON'T support anti-bypass. Owner UI should warn/refuse paste-link URLs.
4. **3 free sessions/day** — if one user runs through our 3-checkpoint chain that uses Linkvertise twice, they hit the cap at the 2nd session. Don't chain Linkvertise twice in one flow.
5. **Geo-gating on Linkvertise side** — some countries silently get 0 ads (so no hash issued). Visitor returns to our callback with no `?hash=` — looks like bypass. Solution: detect missing hash, redirect to a "your country isn't supported by this provider" message.

### Account requirements

- Stripe-equivalent KYC for payouts above ~$100/month.
- Real-name verification required.
- Some scripts (NSFW, etc.) get account terminated — check Linkvertise ToS before integrating in sensitive niches.

### Support

- Email: `[email protected]` (from blog)
- Discord: linkvertise.com/discord
- Average response time: 2–3 business days

---

## Work.ink

**Domain:** `work.ink`, dashboard `dashboard.work.ink`
**Adapter:** `core/integrations/rewards/providers/workink.ts`
**Verify endpoint:** `GET work.ink/_api/v2/token/isValid/<token>?deleteToken=1`

### CPM economics

- **Public claim:** "up to $40 CPM," some publishers report €50–€100+ for premium desktop traffic.
- **Realistic average:** **$15–$22 CPM**.
- **Guaranteed minimum CPM** (Work.ink's published floor):
  - US / Australia: **$25+**
  - Canada / Japan / South Korea: $20+
  - UK / Germany: $15+
  - South Africa / Spain: $12+
  - France / Italy / Mexico: $10+
  - Other tier-2 countries: floor varies

Work.ink generally **out-performs Linkvertise on US/AU traffic by 1.5–2x**. Owners with primarily Western traffic should prefer Work.ink as primary, Linkvertise as fallback.

### Payouts

- **Min payout:** $5 (some sources say $1 — verify on signup)
- **Schedule:** Monthly default; **weekly available**
- **Methods:** PayPal, bank transfer
- **Processing time:** "Reliable" per Trustpilot (4.x rating); typical 1–3 business days after request

### Token format

- **UUID v4** (not hex). E.g. `f47ac10b-58cc-4372-a567-0e02b2c3d479`.
- Smaller storage footprint than Linkvertise's 64-char hex.
- Each token has a **publisher-configurable TTL** (set in the link's settings on Work.ink dashboard).
- Response body includes `info.byIp` (IP of token-creator) — useful for cross-checking client IP at `/callback` time. If `info.byIp !== request.ip` → suspicious, log it.

### Response shape

```json
{
  "valid": true,
  "deleted": true,
  "info": {
    "token"       : "f47ac10b-58cc-4372-a567-0e02b2c3d479",
    "createdAt"   : "2026-05-12T10:23:00Z",
    "byIp"        : "192.0.2.1",
    "linkId"      : "abc123",
    "expiresAfter": "2026-05-12T10:33:00Z"
  }
}
```

### Edge cases / known issues

1. **`?deleteToken=1` consumes the token even if `valid=false`** — confirm in testing; if so, retry on transient errors is unsafe.
2. **UUID format check before calling verify** — if `returned_hash` doesn't match UUID v4 regex, skip the API call (saves a round-trip).
3. **`info.byIp` can be IPv6** — store as text, don't assume IPv4.
4. **Multi-use mode is publisher-side toggle** — if owner sets `single_use=false` in our config but their Work.ink link is set to single-use, every retry fails. Surface the mismatch in the admin UI.

### Support

- Email: `[email protected]`
- Discord: discord.gg/workink
- Blog: blog.work.ink (active, frequently updated)
- Trustpilot: 4.x rating

---

## Lootlabs

**Domain:** `lootlabs.gg`, dashboard `creators.lootlabs.gg`
**Adapter:** `core/integrations/rewards/providers/lootlabs.ts`
**Verify endpoint:** Limited — encryption is the verification (AES-256-bound to publisher key)
**Other endpoints:**
- `POST creators.lootlabs.gg/api/public/url_encryptor` — create encrypted destination URL
- `POST creators.lootlabs.gg/api/public/content_locker` — create a content-locker link
- `GET creators.lootlabs.gg/api/public/reports` — earnings/stats

### CPM economics

- **Revenue share:** **80% to publisher / 20% to Lootlabs**.
- CPM varies wildly by tier (4 tiers: 1=Trending, 2=Gaming, 3=Profit Max, 4=Software Products).
- **Tier 4 (Software Products)** = highest CPM, recommended for Roblox script audience.
- Per-impression rate not publicly advertised — use `/reports` API to monitor in production.

### Payouts

- **Schedule:** **Net+30** automatic (so May earnings paid end of June)
- **Methods:** PayPal, Payoneer, bank wire, **Bitcoin**, WebMoney, Paxum
- **Min payout:** Not publicly stated — typically $10–$25 industry-standard

### Token format

- **AES-256 encrypted base64-url string** (e.g. `oUxJ2u2ePCkLdIsE80YCcg%3D%3D`)
- **Per-publisher encryption** — only your `api_token` can decrypt
- No standalone "verify" endpoint documented — the assumption is: if the encrypted token decrypts cleanly with your key, it's valid.
- This is **structurally different** from Linkvertise/Work.ink — Lootlabs trusts the cryptography rather than a server-side single-use store.

### Edge cases / known issues

1. **No single-use guarantee on Lootlabs side** — same encrypted token might decrypt successfully more than once unless we enforce idempotency client-side (our `reward_completions` UNIQUE constraint covers this).
2. **No public verify endpoint** — if a token decrypts but the payload is malformed/old, we have no way to ask Lootlabs "is this still valid?". Our adapter's only check is format validity. The risk: a replay attack across different click_tokens. Mitigated by: tying `provider_hash` to `(click_id, checkpoint_id)` UNIQUE in `reward_completions` — same hash can't earn two completions across different sessions.
3. **AES-256 decryption library required** — Node's `crypto.createDecipheriv('aes-256-cbc', ...)` works. Lootlabs docs don't publish the exact mode (CBC vs GCM vs CTR) — likely CBC with PKCS7 padding. Verify empirically.
4. **Statistics API requires `feeds=<feed_id>`** — feed IDs are per-publisher; owners must paste theirs in our config.

### Content Locker vs URL Encryptor

- **URL Encryptor**: simpler — wraps a single destination URL. We use this for redirect-style checkpoints.
- **Content Locker**: full-page Lootlabs UI with 1–5 tasks. More user friction but higher CPM. Optional for v1 — for owners who want more revenue, less conversion.

### Support

- Help center: `help.lootlabs.gg`
- Discord bot for stats: top.gg/bot/1204693168738803792
- Trustpilot: 4.1 rating

---

## Stubbed providers (Shrtfly, ShrinkEarn, Kicia.net, Rinku.pro, Lockr.so, BstShrt)

Day-1 ships stubs that return `false` from `verify_completion`. Implement when:

| Provider | Priority | Notes |
|---|---|---|
| **ShrinkEarn** | Medium | Old-school URL shortener. Lower CPM but very simple verify API. Document at shrinkearn.com/developers. |
| **Lockr.so** | Medium | Newer competitor; growing fast. Has Discord-OAuth-native flow. |
| **Shrtfly** | Low | Marginal CPM. Mostly relevant for low-budget setups. |
| **Kicia.net** | Low | Russian/CIS-focused; relevant only if owner has CIS audience. |
| **Rinku.pro** | Low | Newer; reputation unclear. Recommend waiting 6mo before integrating. |
| **BstShrt** | Low | Smaller; verify reputation before integrating. |

For each, before integration:
1. Sign up + KYC (real-name verification, payout setup).
2. Read their developer docs for the verify-API shape.
3. Implement adapter following the existing `linkvertise.ts` / `workink.ts` patterns.
4. Add to `PROVIDER_ADAPTERS` registry.
5. QA with a real link end-to-end.

---

## Provider selection guide (for owners)

| If owner's audience is... | Recommend primary + fallback |
|---|---|
| Primarily US / English-speaking | **Work.ink primary** (high USD CPM) → **Linkvertise fallback** |
| Mixed global, big EU | **Linkvertise primary** (good DE/FR rates) → **Work.ink fallback** |
| Asia / SE Asia heavy | **Lootlabs primary** (tier 4 software locker) → **Linkvertise fallback** |
| Mobile-dominant | **Work.ink** (mobile-friendly UI) |
| Privacy-conscious audience | **Lootlabs** (less aggressive ads, better UX) |

Surface this advice in the owner-facing "Create Provider Credential" UI as a helper text.
