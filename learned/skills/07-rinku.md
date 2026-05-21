---
provider           : Rinku.pro
integration_model  : no-verify
verify_method      : none
needs_callback_url : false
docs_login_required: true
last_verified      : 2026-05-13
---

# Rinku.pro

## Summary

Rinku.pro is a monetized URL shortener operated by **Fly Inc** (same outfit as `rinku.me` and `7mb.io`). Branding leans on a "growth-tool for publishers" angle: bulk shorten, geo-tier CPM, daily payouts, $10 minimum. Public-facing technical documentation is **effectively absent** — the homepage advertises an "Advanced API" for bulk link CRUD but the linked docs portal (`api.publisher.house`) returns a stub page with no content beyond the title. There is **no publicly documented anti-bypass / postback / server-side verify endpoint**, which is structurally different from Linkvertise and Work.ink. What public chatter exists about Rinku is about **bypassing** it (ad-blocker scripts, focus-state spoofing, captcha auto-solve) rather than integrating with it. The name "rinku" is the Japanese loanword for "link" (リンク), but there's no evidence the operator is Japanese — most signals point to a generic AdLinkFly-style shortener with a fresh skin. Treat this provider as **integration-blocked until we sign up and inspect the publisher dashboard ourselves**.

## Integration model

**`no-verify` (client-side-trust).**

Based on bypass-community reverse-engineering (codeberg #165 against `amm0ni4/bypass-all-shortlinks-debloated`), Rinku enforces completion **entirely client-side**:

- CAPTCHA gate (manual click, button disabled until solved)
- Countdown timer that requires `document.hasFocus() === true` to tick
- "Click ad and stay on tab for 15s" steps with MutationObserver-driven button reveal
- Modal/interstitial overlays
- No mention of a server-side hash/token issued on completion
- Frequent rotating redirect domains (1–3 day cadence) — suggests their threat model is ad-blocker filter lists, not bypass-API abuse

This matches the **AdLinkFly clone** pattern: the shortener earns by serving ad impressions; the publisher's destination URL is reached purely by the user's browser following the final redirect. There is no documented "callback your backend so we can confirm the user really completed it" hook in any public source.

If Rinku does have a private postback feature, it's gated behind the publisher dashboard. Until then, assume **no verifiable server-side completion proof** — same structural risk as Lootlabs but worse, because Lootlabs at least gives us a publisher-keyed encrypted token; Rinku's redirect is just a redirect.

## Auth model

Unknown. The homepage describes signup as "no forms, no interviews" — likely email + password, no KYC up front. The "Advanced API" presumably uses an API key from the dashboard, but the format (bearer header? query param?) is not publicly documented. Telegram + Discord are the listed support channels — typical of obscure-shortener operations.

## API contract

**No public API contract.** The only public endpoints implied are:

- Storefront: `https://rinku.pro/` (marketing)
- Short-link host: `https://rinku.pro/<short-code>` (user-facing)
- Stub docs: `https://api.publisher.house/` (currently empty)
- Rotating redirect-chain hosts (e.g. `actualpost.com`, `makego.net`, `sakazi.net` …) used internally during the ad sequence — not stable, not for publisher use.

No endpoint paths, no JSON shapes, no token format, no TTL, no single-use semantics are publicly documented.

## Dashboard UI notes

Per the homepage: publishers get **real-time analytics with geo breakdowns**, link management, and payout configuration. Daily payouts with $10 minimum. The published CPM tier table:

| Tier | Region | Rate (USD CPM) |
|------|--------|----------------|
| 1    | US, AU, CA, JP, KR | $22.00 |
| 1    | DE, UK, ZA, ES     | $13.50 |
| 2    | FR, IT, MX, NL, SA, CL | $10.00 |
| 2    | BE, PE, PT, SG, SE | $8.00 |
| 3    | Other              | $6.00 |
| 3    | IN, ID, PH, VN     | $3.00 |

These rates are aggressive relative to Work.ink's published floors — either a real differentiator or marketing puffery. Not verifiable without an account.

## Our adapter — current state

Path: [lua-aegis/core/integrations/rewards/providers/rinku.ts](../../lua-aegis/core/integrations/rewards/providers/rinku.ts)

Stub. 22 lines. `verify_completion()` logs `[ - REWARDS - ] rinku.pro adapter not yet implemented` and returns `false`. `build_redirect_url()` returns `cp.url` unchanged. Day-1 ship plan correctly leaves it as a stub; `10-provider-deep-dive.md` flags it as **Low priority — "newer; reputation unclear. Recommend waiting 6mo before integrating."**

## Suggested adapter shape (pseudocode)

Two implementation paths exist:

**Path A — `no-verify` (treat as best-effort):**

```ts
export const rinku: provider_adapter = {

  id: 'rinku',

  build_redirect_url(cp /*, click_token, config */) {
    return cp.url
  },

  async verify_completion(click_token, returned_hash /*, config */) {
    // - no documented server-side verify endpoint. - \\
    // - rinku enforces completion client-side; the redirect IS the proof. - \\
    // - trust ANY callback hit and rely on our own click_token + reward_completions UNIQUE - \\
    // - constraint for replay protection. mark this provider as 'no-verify' in the UI - \\
    return returned_hash != null && returned_hash.length > 0
  },
}
```

**Path B — speculative postback (only if the dashboard reveals one):**

```ts
async verify_completion(click_token, returned_hash, config) {
  const cfg = config as { api_key: string }
  const res = await fetch(
    `https://rinku.pro/api/v1/verify?token=${cfg.api_key}&hash=${returned_hash}`,
    { method: 'POST' },
  )
  if (!res.ok) return false
  const body = await res.text()
  return body.trim().toUpperCase() === 'TRUE'
}
```

Path B is **pure guesswork** mirroring Linkvertise's shape — do **not** ship without first confirming via the actual publisher dashboard.

Either way, the admin UI should mark Rinku checkpoints with a **"trust-only — bypass-resistant verification not available"** badge.

## Anti-bypass / known bypasses

Rinku's **client-side** anti-bypass surface:

- Tab-focus check (`document.hasFocus()`) — defeated by overriding the function.
- Countdown timer dependent on focus — same defeat.
- CAPTCHA on entry — manual click required, but bypass scripts auto-click after solve.
- Visibility-toggled "Continue" buttons (`display: none` → `block` after timer) — defeated via MutationObserver.
- Modal overlays — defeated via `style.display = 'none'`.
- Ad-block detection page reload trick — bypass scripts reload to land on the timer variant.
- Frequent domain rotation (1–3 days) to evade uBlock/uAssets filter lists.

Public bypass services that **already support Rinku**:
- **izen.lol** (Zen Bypass)
- **bypass.link**
- **bypassunlock.com**
- **keybypass.net**
- Greasyfork "Bypass All Shortlinks" userscripts (issue #165 + PR #173 added Rinku domains)

This is why no integration of Rinku into lua-aegis can give us strong abuse resistance: there is no server-side cryptographic proof of completion. Until Rinku ships a real anti-bypass API (Linkvertise-style), checkpoints using Rinku are **economically meaningful only**, not security-meaningful.

## Sources

1. [Rinku.PRO homepage](https://rinku.pro/) — marketing copy, CPM tiers, payout terms.
2. [Fly Inc bypass tracker #165 — Codeberg](https://codeberg.org/amm0ni4/bypass-all-shortlinks-debloated/issues/165) — reverse-engineered client-side anti-bypass mechanics.
3. [Add Rinku Domain — Codeberg PR #173](https://codeberg.org/Amm0ni4/bypass-all-shortlinks-debloated/pulls/173) — confirms ongoing community bypass support.
4. [uBlockOrigin/uAssets discussion #27472](https://github.com/uBlockOrigin/uAssets/discussions/27472) — adblock-detection arms race.
5. [izen.lol (Zen Bypass)](https://izen.lol/) — lists Rinku among 50+ already-bypassed providers.
6. [api.publisher.house](https://api.publisher.house/) — Rinku's nominal "API documentation" portal; currently a stub.

## Open questions

1. **Is there a postback / server-verify endpoint at all?** Only knowable by signing up. Until verified, must be assumed `no-verify`.
2. **API key format and auth scheme?**
3. **Does Rinku attach any token / hash on redirect back to the destination URL?**
4. **Single-use vs multi-use semantics?**
5. **Are the published CPM tiers honest?**
6. **What's Fly Inc's payout reliability?** Trustpilot / Discord / Telegram sentiment is thin.
7. **Does the "Advanced API" allow programmatic short-link creation?**
8. **Is Rinku.pro the same legal entity as Rinku.me and 7mb.io?**
9. **Recommendation:** keep stub. Revisit only after (a) a paying owner specifically requests Rinku, or (b) Fly Inc publishes real API docs.
