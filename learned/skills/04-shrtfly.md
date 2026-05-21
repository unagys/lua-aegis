---
provider           : Shrtfly
integration_model  : no-verify
verify_method      : none
needs_callback_url : false
docs_login_required: true
last_verified      : 2026-05-13
---

# Shrtfly

## Summary
Shrtfly (shrtfly.com, operated by Fly Inc.) is a monetized URL shortener in the **AdLinkFly / AdFly clone family**. Visitors clicking a Shrtfly link land on an interstitial page with 3–4 timed steps plus advertisements, then get redirected to the publisher's destination URL. Public technical documentation is thin: the marketing site, blog, and FAQ all reference "a developer API" and a `member/tools/api` dashboard panel, but the full API reference is gated behind a publisher login. Based on the AdLinkFly upstream docs (which Shrtfly's API surface clearly mirrors — same "Token Key" terminology, same WordPress plugin shape, same Quick Link / Full Page Script feature set), the API is **shorten-only** and returns a JSON `{ status, shortenedUrl }`. **No postback, webhook, callback verification, or completion token is documented anywhere in the public material.** Treat that as the load-bearing finding for this dossier.

## Integration model

**No-verify / trust-redirect.** The only confirmed flow:

```
1. Publisher → POST/GET shrtfly shorten API ({ url: <our callback> }) → returns short URL
2. User clicks short URL
3. Shrtfly interstitial: 3-4 steps + ads + countdown timer
4. Shrtfly 302s the user to the destination URL the publisher supplied
   - URL is the literal string the publisher gave at shorten time
   - No token, no hash, no nonce, no signature is appended
5. Our callback URL is hit by the browser with nothing distinguishing it from
   a direct visit
```

Because step 5 carries no provider-signed proof-of-completion, the server **cannot prove the visitor actually traversed the interstitial**. Anyone who knows or guesses the destination URL can hit it directly. This is the same trust model AdLinkFly ships with by default.

Unless Shrtfly has a private "advanced API" exposed in the logged-in publisher panel (plausible, undocumented publicly), there is no way to build a Linkvertise-style hash-verify or Lootlabs-style postback adapter against Shrtfly.

## Auth model
- Single credential: **Token Key** (publisher's API token), pulled from the dashboard at `https://shrtfly.com/member/tools/api`.
- Passed as a query parameter (`api=<token>`) on the shorten endpoint, following AdLinkFly convention.
- No OAuth, no per-link signing secret, no separate "verify key" surfaced in any public doc.

## API contract

Reconstructed from AdLinkFly upstream docs — Shrtfly's API matches this shape per the WordPress plugin and npm wrapper (`@marconneves/shortener-link`) that list it alongside other AdLinkFly clones.

**Shorten endpoint (assumed):**
```
GET https://shrtfly.com/api?api=<TOKEN>&url=<DESTINATION>[&alias=<CUSTOM>][&type=<1|2>]
```

**Response (JSON):**
```json
{
  "status": "success",
  "shortenedUrl": "https://shrtfly.com/xxxxx"
}
```
On failure: `{ "status": "error", "message": "<reason>" }`.

**Quick Link variant:**
```
GET https://shrtfly.com/st?api=<TOKEN>&url=<DESTINATION>
```
Same response shape.

**Verify endpoint:** none documented. The publisher's only signal that a click happened is the dashboard analytics / earnings counter — not a per-click postback.

## Dashboard UI notes
- Publisher dashboard lives under `shrtfly.com/member/...`. The API panel is reported as `/member/tools/api`.
- Token Key is generated once per account and reused — there is no per-link secret rotation.
- WordPress plugin (`KinG-InFeT/wp-shrtfly-integration`) exposes the same Token Key field plus domain include/exclude and a Mainstream/Adult ad-type toggle.
- Help center (`help.shrtfly.com`) has user-facing articles ("how to create your first short link", "how to bypass Shrtfly links") but no developer reference page accessible without login.

## Our adapter — current state

Path: [lua-aegis/core/integrations/rewards/providers/shrtfly.ts](../../lua-aegis/core/integrations/rewards/providers/shrtfly.ts)

Stub. `build_redirect_url` returns `cp.url` as-is (i.e. it hands the user the raw destination, with no Shrtfly indirection). `verify_completion` returns `false` unconditionally. Net effect: checkpoints configured with provider `shrtfly` cannot complete, no keys are ever issued through this path. Safe-by-default, which is the right state until we know how (or whether) verification can be done.

To make this a real adapter we would need to (a) call the Shrtfly shorten API at checkpoint creation time to produce the actual short URL, store it on the checkpoint row, and return it from `build_redirect_url`; and (b) decide what `verify_completion` should look at — which is the unresolved question below.

## Suggested adapter shape (pseudocode)

Two options, neither great:

**(a) Trust-redirect** — minimal effort, weak security:
```ts
async verify_completion(ctx) {
  // - no provider signal — accept the callback if our own click_token is valid - \\
  // - and the request looks like it came from a Shrtfly redirect                 - \\
  const token_ok    = await nonce_store.consume(ctx.click_token)
  const referer_ok  = ctx.request.headers.get('referer')?.includes('shrtfly.com')
  return token_ok && Boolean(referer_ok)
}
```
Referer is trivially spoofable, so this catches only the laziest bypasses.

**(b) Don't ship Shrtfly as a real provider — recommended.** Keep the stub, document why in the admin UI ("Shrtfly has no public completion-verification API; enabling it would let any user bypass the checkpoint by hitting the callback directly"), and remove it from the provider picker until either Shrtfly exposes a postback mechanism or we accept the trust-redirect tradeoff intentionally.

A theoretical option (c) — scrape the publisher dashboard's per-link click counter — is not viable: counters are aggregate, delayed, and rate-limited, and any scraping would break the moment Shrtfly changes the dashboard HTML.

**Recommend (b)** until we either find a verify endpoint behind the publisher login or get a product-level decision that trust-redirect is acceptable for low-value checkpoints.

## Anti-bypass / known bypasses
- Shrtfly is listed as a supported target by **`XxEASTRxX/bypass-tools-web`** (multi-shortener bypass tool covering Linkvertise, Lootlabs, Work.ink, Fly.inc, Shrtfly, Linkunlocker, etc.).
- **`Bypass All Shortlinks`** / **`bypass-all-shortlinks-debloated`** on Greasy Fork and GitHub.
- The **`adLBypasser`** userscript on Greasy Fork explicitly supports the same family of AdFly-style shorteners.
- Shrtfly's own help center has an article literally titled **"How to bypass ShrtFly links?"** — its existence implies bypassing is a known, common end-user behavior.

Because there is **no provider-signed token** on the destination URL, the cheapest bypass is "just hit the destination URL directly" — no userscript needed once you have the long URL. Anything we do server-side cannot recover from that.

## Sources
- [Shrtfly FAQ](https://shrtfly.com/pages/faq)
- [Shrtfly WordPress plugin guide](https://shrtfly.com/blog/shrtfly-wordpress-plugin/)
- [Shrtfly help center](https://help.shrtfly.com/) (lists "how to bypass" article)
- [AdLinkFly upstream docs](https://docs.mightyscripts.com/adlinkfly/) — parent script
- [WordPress plugin reference](https://github.com/KinG-InFeT/wp-shrtfly-integration)
- [Multi-shortener npm wrapper](https://github.com/TheMarkWill/Shortener)
- [Bypass tool targeting Shrtfly](https://github.com/XxEASTRxX/bypass-tools-web)
- [Greasy Fork userscripts for shrtfly.com](https://greasyfork.org/en/scripts/by-site/shrtfly.com)

## Open questions
- **Is there a verify/postback endpoint behind the publisher login?** Public docs don't mention one, but the API panel page itself is login-gated.
- **Does the destination URL ever carry a token or hash on real redirects?** Public material says no, AdLinkFly parent says no — but worth a one-time live test through a real Shrtfly short link to be sure.
- **Per-link aliases as a weak nonce?** If we shorten each checkpoint click with a unique `alias` and only accept callbacks within N seconds, it raises the cost of replay slightly — but the destination URL still leaks.
- **Does Shrtfly's `member/tools/api` panel let the publisher set a per-account "postback URL"?** Some AdLinkFly forks have added this feature.
- **Earnings-API for after-the-fact reconciliation?** Even if there's no real-time postback, an endpoint listing recent click events with timestamps would let us do delayed verification.
