---
provider           : ShrinkEarn
integration_model  : no-verify
verify_method      : none
needs_callback_url : false
docs_login_required: false
last_verified      : 2026-05-13
---

# ShrinkEarn

## Summary

ShrinkEarn is an **AdLinkFly-based** (MightyScripts Codecanyon script) monetized URL shortener — same family as ShrtFly, Droplink, GPLinks, etc. Its public developer API exposes **only one endpoint**: a link-creation GET that returns a short URL as JSON. **There is no verify endpoint, no postback URL, no callback hash, no anti-bypass token.** The publisher creates a short link via API, the visitor goes through ShrinkEarn's ad page, and ShrinkEarn redirects them to the destination URL the publisher specified at link-creation time — full stop. **This is exactly the "ada yang gaperlu return url" case the user pointed at**: there is nothing for our backend to call to confirm that the click actually happened, because ShrinkEarn doesn't expose any such signal. Luarmor's own docs implicitly admit this — their ShrinkEarn integration is described as "same as Work.ink, just paste the API token, everything else is automatic," with **no mention of a postback URL, CLICK_ID, IP, or UNIQUE_ID macro**. Bottom line: ShrinkEarn is structurally weaker than Linkvertise / Work.ink / Lootlabs and any "verification" we ship is trust-based at best.

## Integration model

```
publisher (us)
  │
  │  GET https://shrinkearn.com/api?api=<API_TOKEN>&url=<destination>
  ▼
ShrinkEarn  ───────►  { "status": "success", "shortenedUrl": "https://shrinkearn.com/xxxxx" }
  │
  │  (we hand the short URL to the visitor)
  ▼
visitor                                              destination URL
  │                                                  (whatever we set as <destination>
  ├─► shrinkearn.com/xxxxx                            at link-creation time — typically
  ├─► ad page (countdown, captcha, ads)               our /callback?step=N&click_token=...)
  └─► redirect to <destination>                       │
                                                      ▼
                                              our backend gets a hit
                                              ── but has NO way to verify ──
                                              the visitor actually went
                                              through ShrinkEarn first
```

Contrast with the providers we already integrate:

| Provider     | Verify endpoint                                    | Token format        | Our side can prove the click happened? |
|--------------|----------------------------------------------------|---------------------|----------------------------------------|
| Linkvertise  | `POST /api/v1/anti_bypassing?token=&hash=`         | 64-char hex hash    | Yes (single-use, 10s TTL)              |
| Work.ink     | `GET /_api/v2/token/isValid/<token>?deleteToken=1` | UUID v4             | Yes (single-use, configurable TTL)     |
| Lootlabs     | Postback fired to publisher URL                    | UNIQUE_ID + CLICK_ID| Yes (S2S)                              |
| **ShrinkEarn** | **none**                                         | **none**            | **No**                                 |

## Auth model

- A single **API token** generated in the ShrinkEarn member panel under `Tools → Developer API` (`https://shrinkearn.com/member/tools/api`, gated by member login).
- Sent as `?api=<token>` on the link-creation endpoint.
- No OAuth, no signed request, no IP allowlist documented.
- One token per publisher account; rotating it requires regenerating it in the panel.

## API contract

Standard AdLinkFly developer API (verbatim from `docs.mightyscripts.com/adlinkfly/`):

```
GET https://shrinkearn.com/api?api=<API_TOKEN>&url=<destination_url>
   [&alias=<custom_alias>]
   [&format=text]                # optional: return plain text instead of JSON
```

JSON response:

```json
{
  "status"      : "success",
  "shortenedUrl": "https://shrinkearn.com/xxxxx"
}
```

Error response (AdLinkFly-standard):

```json
{ "status": "error", "message": "<reason>" }
```

Quick-Link variant (one-shot redirect, no pre-created short URL):

```
GET https://shrinkearn.com/st?api=<API_TOKEN>&url=<destination_url>
```

**There is no `/verify`, `/check`, `/click`, `/postback`, or webhook endpoint anywhere in the documented AdLinkFly API surface.** The Luarmor docs corroborate this: their ShrinkEarn flow is "paste API token, everything else is automatic" — no postback URL configuration, unlike their Lootlabs flow which explicitly requires pasting a postback URL with CLICK_ID/IP/UNIQUE_ID macros.

## Dashboard UI notes

1. Log in at `https://shrinkearn.com/member/login`.
2. Navigate to **Tools → Developer API** (`/member/tools/api`).
3. Copy the API token (single token per account; regenerate button available).
4. Paste it into our admin UI's ShrinkEarn credential field.

That's the entire onboarding. There is no anti-bypass toggle, no postback URL field, no per-link advanced settings exposed via API.

## Our adapter — current state

Path: [lua-aegis/core/integrations/rewards/providers/shrinkearn.ts](../../lua-aegis/core/integrations/rewards/providers/shrinkearn.ts)

Today it's a no-op stub that returns `false` from `verify_completion`.

**Key finding for the user**: even with a full implementation, `verify_completion` has **no upstream API to call**. ShrinkEarn does not expose a hash, token, or postback we can validate server-side. Any production version is, by definition, a trust-based adapter.

## Suggested adapter shape (pseudocode)

**Recommendation: do NOT ship ShrinkEarn as a `verified` provider in our reward tier system.** The most we can do is two weak strategies:

### Strategy A — "create-link-on-demand, trust the click"

```ts
export const shrinkearn: provider_adapter = {
  id: 'shrinkearn',

  // - we generate a fresh ShrinkEarn link whose destination is our /callback - \\
  // - URL with click_token + step embedded. that callback is the "proof". - \\
  async build_redirect_url(cp, click_token, config) {
    const cfg = config as { api_token: string }
    const our_callback = `${BASE}/api/v3/r/${cp.slug}/callback`
                       + `?step=${cp.position}`
                       + `&click_token=${click_token}`
    const api_url = `https://shrinkearn.com/api`
                  + `?api=${cfg.api_token}`
                  + `&url=${encodeURIComponent(our_callback)}`
    const res     = await fetch(api_url).then(r => r.json())
    if (res.status !== 'success') throw new Error('shrinkearn_create_failed')
    return res.shortenedUrl
  },

  // - no upstream verify exists. trust the click_token via our nonce store. - \\
  async verify_completion(click_token /*, returned_hash, config */) {
    return true
  },
}
```

### Strategy B — referrer check (slightly less weak)

Add a `Referer: shrinkearn.com` check at our `/callback`:

```ts
async verify_completion(_click_token, _hash, _config, ctx) {
  const ref = ctx?.headers?.get('referer') ?? ''
  return /^https?:\/\/(www\.)?shrinkearn\.com\//.test(ref)
}
```

Trivial to spoof, but raises the floor for casual `bypass.city`-style tools that just GET the destination URL directly.

### What we *cannot* do

- Single-use enforcement at the provider level (no hash to consume).
- TTL enforcement (no token with an expiry).
- IP cross-check against provider records (none exposed).
- Replay detection beyond our own `reward_completions UNIQUE` constraint.

### UI surfacing

Mark ShrinkEarn in the admin "Create Provider Credential" UI with a badge: **"Unverifiable — pays out on trust"**. Owners should be told explicitly that ShrinkEarn checkpoints are easy to bypass and should only be used as one of several stacked checkpoints (or for low-value rewards).

## Anti-bypass / known bypasses

ShrinkEarn does have **client-side** anti-bypass — Cloudflare bot challenge, countdown, captcha on the ad page — but it's entirely on their side, not exposed to publishers. From the publisher's perspective there is no signal to check.

Bypass landscape (May 2026):
- **FastForward** (Chromium/Edge/Firefox extension, maintained fork of Universal Bypass) supports ShrinkEarn natively. FastForward issue #976 shows the bypass occasionally breaks when ShrinkEarn rotates Cloudflare/captcha configs, but is quickly re-fixed.
- **Bypass.City** and similar SaaS bypassers list ShrinkEarn as supported.
- **Bypass All Shortlinks** (greasyfork userscript, 100k+ installs) lists `shrinkearn.com` as "working properly".
- **AdGuard SDNS filter** issue #1857 tracks ShrinkEarn — community-curated.
- Various **GitHub** scripts (e.g. `MohammadKobirShah/ShortLink-Bypass`, `gongchandang49/bypass-all-shortlinks-debloated`, `furjac/FG_Money-Glitch` using Selenium + captcha solvers) automate the flow.

Because the only thing a bypass tool needs to do is land on the destination URL once — and there is **no server-side proof** ShrinkEarn ever saw the visitor — these tools effectively negate ShrinkEarn checkpoints with near-zero detection risk on our side.

## Sources

- [AdLinkFly Developer API documentation](https://docs.mightyscripts.com/adlinkfly/) — canonical API contract; no verify endpoint documented
- [AdLinkFly install-doc mirror](https://sourcecodec.net/install-doc/2020/07/AdLinkFly/documentation/index.html)
- [Luarmor — Ad System (Rewards)](https://docs.luarmor.net/ad-system-rewards) — ShrinkEarn flow is "paste API token, everything else automatic"; no postback URL
- [ShrinkEarn homepage](https://shrinkearn.com/) and [payout rates](https://shrinkearn.com/payout-rates)
- [kevinnadar22/shortzy](https://github.com/kevinnadar22/shortzy) — unofficial Python AdLinkFly wrapper
- [techishfellow/adlinkfly-telegram-bot](https://github.com/techishfellow/adlinkfly-telegram-bot) — reference implementation
- [FastForward issue #976 (ShrinkEarn bypass)](https://github.com/FastForwardTeam/FastForward/issues/976)
- [AdGuard SDNS filter issue #1857](https://github.com/AdguardTeam/AdGuardSDNSFilter/issues/1857)
- [MohammadKobirShah/ShortLink-Bypass](https://github.com/MohammadKobirShah/ShortLink-Bypass)

## Open questions

- **Does ShrinkEarn offer a private/whitelabel verify API to high-tier publishers?** Their support email is `admin@shrinkearn.com` — worth asking directly if we ever care to ship ShrinkEarn as a real verified provider.
- **What does the AdLinkFly `/st/` Quick Link endpoint do differently from `/api/`?** Docs say "direct access" — does it skip a database round-trip and return a one-shot redirect URL?
- **Does ShrinkEarn record click stats per-API-token that we could poll via an undocumented endpoint?** Whether a publisher-facing GET endpoint exists is unverified.
- **Is the `format=text` parameter reliable?** Saves a JSON parse but undocumented in some AdLinkFly mirror docs.
- **Per-domain rate limits?** Not documented anywhere. Empirical testing needed before pointing production traffic at the link-creation API.
- **Cloudflare ban risk on our outbound IP?** If we generate many links per minute from one egress IP, ShrinkEarn's Cloudflare may rate-limit us.
- **Account termination policy** for "low-quality traffic" (bot-like)? Roblox script-key audiences may hit this.
