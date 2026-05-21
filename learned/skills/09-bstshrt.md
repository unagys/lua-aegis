---
provider           : BstShrt
integration_model  : unknown
verify_method      : unknown
needs_callback_url : unknown
docs_login_required: true
last_verified      : 2026-05-13
---

# BstShrt

## Summary

BstShrt **is** a real service hosted at `https://bstshrt.com/` — a young (registered 2025-08-16 via Hostinger, fronted by Cloudflare) **social-unlock content locker** in the same broad category as Work.ink and Lootlabs' Content Locker, but oriented toward "social steps" (subscribe / follow / join Discord / like) rather than pure ad-walls. It self-describes as a tool to "grow your audience from every click." It has **no public developer documentation, no `/api` or `/docs` page (both return 404), and no public GitHub repos** (the `bstshrt` GitHub org exists but its activity is private and it has zero public repos). So while we can confirm what BstShrt is, **we cannot confirm the exact verify wire format without signing up to the dashboard.** Its visibility in the bypass-tool ecosystem (KeyBypass, bypass.tools, bypass-tools-web, BypassUnlock all list it) confirms it's used in Roblox key-system flows.

## Integration model

**Content locker (social-unlock).** A creator creates a locker at a URL like `https://bstshrt.com/u/<slug>` (confirmed live example: `https://bstshrt.com/u/rblxscripts`). The visitor lands on a small page showing "Follow the social steps to proceed — Step 1 of N: Subscribe / Follow / Join Discord / etc." Once all required steps are recorded server-side, BstShrt redirects to the creator's destination URL. Optional ad-monetization can be layered on top of the social steps.

**Closest analogue in our existing adapters:** Lootlabs Content Locker (full-page provider-hosted unlock UI with multiple tasks) more than Linkvertise/Work.ink (which are pure ad-walls).

## Auth model

Unknown. Dashboard login is email+password at `https://bstshrt.com/signin`. There is no advertised API key, OAuth flow, or developer settings page accessible without an account. The most likely pattern (consistent with the rest of this category) is: **dashboard-issued long-lived API token**, passed either as `Authorization: Bearer <token>` or `?api_token=<token>` on a verify endpoint. Cannot confirm without signing up.

## API contract

**Unknown.** None of `/api`, `/docs`, `/developers`, or `/docs/api` exists — all return HTTP 404. No publicly indexed pages reveal endpoint URLs, hash formats, callback shapes, or response envelopes. The locker URLs follow a `/u/<slug>` or `/<creator>/<locker-name>` pattern (e.g. `bstshrt.com/Xenith%20Hub/XenithHub-Lootlabs-Step`), but the post-unlock redirect format — whether it appends `?hash=`, `?token=`, `?data=`, or signs the redirect with HMAC — is not publicly documented.

**Reasonable assumption to test if/when we integrate:** Same pattern as Work.ink: locker redirects user to `<destination>?token=<uuid_or_hex>` and BstShrt exposes a `GET /api/v1/verify/<token>` or similar that returns JSON `{ "valid": true, ... }`. **Must be verified empirically before code is written.**

## Dashboard UI notes

- Marketing page (`bstshrt.com/`) is functional and lists supported platforms: YouTube, X, Discord, TikTok, Twitch, Telegram, Kick, Instagram, Facebook.
- Payouts: **USDT, Ethereum, Claude Pro credits, Discord Nitro** — the "Claude Pro credits" payout option is unusual and suggests the operators are targeting AI/dev-adjacent creators; the Discord Nitro option matches Roblox script-distribution audience.
- Real-time analytics: visitor / click / conversion, drop-off per step.
- Dashboard URL: `/dashboard` (auth-gated).
- No advertised tier of "publisher API access" — may require a higher plan or direct request.

## Our adapter — current state

Path: [lua-aegis/core/integrations/rewards/providers/bstshrt.ts](../../lua-aegis/core/integrations/rewards/providers/bstshrt.ts)

Stub. Returns `false` from `verify_completion`. Registered in `PROVIDER_ADAPTERS` under key `'BstShrt'`. Currently safe — no keys can flow through this provider until implemented.

## Suggested adapter shape (pseudocode)

**Recommendation: keep the stub. Do NOT implement until at least one of these is true:**

1. We have an actual owner who has signed up to BstShrt and obtained an API token + endpoint docs from their support.
2. BstShrt publishes a public developer doc page.
3. We test end-to-end against a real locker we control.

Unlike Kicia.net (which has no findable public surface and should be removed entirely), BstShrt **is** a real, live service that just lacks public API docs. So leave the stub registered, but mark it `experimental` / "owner must contact support for API access" in the admin UI helper text.

When we do implement, the shape will likely look like:

```ts
export const bstshrt: provider_adapter = {

  id: 'bstshrt',

  build_redirect_url(cp /*, click_token, config */) {
    return cp.url
  },

  async verify_completion(click_token, returned_hash, config) {
    // - PLACEHOLDER: actual endpoint TBD. likely shape: - \\
    const cfg = config as { api_token: string }
    const res = await fetch(
      `https://bstshrt.com/api/v1/verify/${returned_hash}`,
      { headers: { Authorization: `Bearer ${cfg.api_token}` } },
    )
    if (!res.ok) return false
    const body = await res.json() as { valid?: boolean }
    return body.valid === true
  },
}
```

Config shape (provisional): `{ api_token: string }`.

## Anti-bypass / known bypasses

BstShrt is **already widely bypassed**. Confirmed in supported-services lists of:

- `bypass.tools` (50+ supported services, BstShrt listed)
- `keybypass.net/supported`
- `XxEASTRxX/bypass-tools-web` (GitHub)
- `BypassUnlock`

This means the social-step verification is client-side replayable, or the unlock token can be reused, or both. Same threat model as every other social-unlock locker: the bypassers are likely **calling BstShrt's own internal API directly** with a forged "completed step" event. Without docs we can't propose defensive mitigations — but the loader-side defenses (single-use `click_token`, `(click_id, checkpoint_id)` UNIQUE in `reward_completions`, IP/UA cross-check) already cover most of the abuse surface on our side.

There is no published anti-bypass token mechanism like Linkvertise's. If one exists, it's only mentioned inside the authenticated dashboard.

## Sources

- [bstshrt.com homepage](https://bstshrt.com/) — confirmed live, describes service, lists supported platforms + payout methods.
- [bstshrt.com/u/rblxscripts](https://bstshrt.com/u/rblxscripts) — confirmed live content locker example, "Step 1 of 1: Subscribe."
- [ScamAdviser report on bstshrt.com](https://www.scamadviser.com/check-website/bstshrt.com) — domain registered 2025-08-16, Hostinger registrar, Cloudflare hosting.
- [github.com/bstshrt](https://github.com/bstshrt) — org exists, activity private, 0 public repos.
- [keybypass.net/supported](https://keybypass.net/supported) — BstShrt listed.
- [bypass.tools](https://bypass.tools/) — BstShrt referenced among 50+ supported services.
- [GitHub XxEASTRxX/bypass-tools-web](https://github.com/XxEASTRxX/bypass-tools-web) — BstShrt explicitly listed.
- [BypassUnlock](https://bypassunlock.com/) — BstShrt referenced (alongside Bstlar, Lockr.so, etc.).
- 404s confirming no public docs: `/api`, `/docs`, `/docs/api`, `/developers` all return HTTP 404.

Sources are thin by design — there is no developer documentation, no community engineering write-up, no public SDK.

## Open questions

- **What is BstShrt's actual verify endpoint?** Path, method, auth header, request body, response shape — all unknown.
- **Does BstShrt issue an anti-bypass / API token at all,** or is the unlock entirely trust-on-redirect (in which case there's no way for us to verify server-side and the adapter is structurally impossible)?
- **What's the redirect query-param shape** — `?hash=`, `?token=`, `?data=`, signed JWT?
- **Is the unlock token single-use or replayable?**
- **Is there a postback / webhook option** the publisher can configure server-to-server?
- **What's BstShrt's CPM and payout reliability?** No published numbers. Trust-score reports range from 20 to 76 — wide spread, indicating not enough data.
- **Are "Claude Pro credits" as a payout method actually real and operational,** or aspirational marketing copy?
- **Should we keep the registry entry?** YES — BstShrt is a real live service, just under-documented. Differs from Kicia.net which has no findable surface at all. Mark it `experimental` in admin UI, ship implementation only when an owner requests it.
- **Is there a parallel "Bstlar" service** that some sources mention alongside BstShrt?
