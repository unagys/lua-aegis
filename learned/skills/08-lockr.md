---
provider           : Lockr.so
integration_model  : callback-hash
verify_method      : hash-query+verify-api
needs_callback_url : true
docs_login_required: true
last_verified      : 2026-05-13
---

# Lockr.so

## Summary

Lockr.so is a newer (2024–2026 era) ad-locker / content-locker positioned as a competitor to Work.ink and Lootlabs, marketed at Roblox / FiveM / Minecraft script publishers. It pitches a dual revenue model — **task-based earnings** plus **recurring Premium** (so visitors who skip the tasks can buy a subscription instead) — and advertises crypto / stablecoin payouts in addition to fiat. JUNKIE's integration docs confirm Lockr.so exposes a **REST API with a per-publisher API key** under `Settings → API`, which slots it into the same "publisher-verifies-via-token" pattern as Linkvertise and Work.ink. But the actual wire format (endpoint URL, request shape, response schema, hash TTL) is **not in any public document I could find** — Lockr's own homepage and docs sit behind Cloudflare with strong bot challenges, and third-party write-ups (JUNKIE, Luarmor) stop short of the wire spec. Treat this dossier as **partial** until we sign up and read the dashboard ourselves. Trust signals are mixed: Lockr is supported by all the major bypassers (Zen, bypass.tools, BypassUnlock, KeyBypass) which is normal for the category, but its Scamadviser / Gridinsoft scores skew negative.

## Integration model

**Category:** Ad-locker / content-locker. Classification is the same as Work.ink / Linkvertise — user is redirected to Lockr, completes 1–N tasks (or pays Premium), Lockr redirects back to publisher with a token, publisher verifies via REST.

```
[User clicks "Get Key"] ──► [Our /redirect issues click_token, sends user to Lockr.so short link]
                                                │
                                                ▼
                                      Lockr task flow (1–N ads, captcha, Premium upsell)
                                                │
                                                ▼ user completes (or buys Premium)
                                      Lockr 302s back to our /callback with ?token=<hash>
                                                │
                                                ▼
                          [Our /callback POSTs to Lockr verify endpoint w/ API key + token]
                                                │
                                                ▼
                                       Lockr responds true/false
                                                │
                                                ▼
                                    [If true → issue script_key to user]
```

The flow is structurally identical to Linkvertise — assume **same shape until proven otherwise**. The key difference vs Work.ink is the likely auth model: Lockr appears to use a Bearer-style API key in headers (mirroring Lootlabs' pattern) rather than a token-in-query-string.

## Auth model

- **Publisher API key** issued from `Settings → API → REST API` in the Lockr.so dashboard. Format unknown (likely 32–64 char hex or base64).
- Expected transport: `Authorization: Bearer <api_key>` in the verify request header (industry default for `.so`-era SaaS). Unverified.
- No OAuth, no per-link tokens, no signature scheme documented.

## API contract

**Public documentation is thin.** What's known:

- Dashboard surface: `Settings → API` exposes a single REST API key.
- JUNKIE supports Lockr as a first-class provider, implying a single-call verify pattern compatible with their generic adapter shape.
- Referral / affiliate domain seen: `lockr.net/r/<referrer>` (suggests `lockr.net` is at least a sibling domain — possibly the bare short-link origin or a redirect host. Treat both `lockr.so` and `lockr.net` as in-scope when matching URLs.)

**Presumed wire format (NOT verified — placeholder until we test):**
```
POST https://api.lockr.so/v1/verify              ← guess; could also be lockr.so/api/verify
Authorization: Bearer <api_key>
Content-Type: application/json

{ "token": "<hash returned in ?token= on callback>" }
```
Presumed response:
```json
{ "valid": true,  "consumed": true,  "info": { ... } }     // Work.ink-style
```
or plain text:
```
TRUE
```
**Do not ship the adapter against the presumed shape** — sign up, capture a real request, then implement.

Hash TTL: unknown. Default to "consume the callback within 10s" until proven safe.

## Dashboard UI notes

From JUNKIE's screenshots (only third-party visibility we have):
- Publisher signup flow: standard email + email-verify + profile completion.
- Sidebar groups: traffic / earnings real-time, link list, **Settings → API** (where the REST API key lives).
- Marketing claims dual revenue stream UI: task-completion earnings + Premium-subscription earnings shown separately.
- Payout methods: fiat, crypto, stablecoins. Withdrawal minimum / cadence unknown.

We've never seen the dashboard ourselves. **Action item:** sign up with a burner email and screenshot the API settings page so future research has a primary source.

## Our adapter — current state

Path: [lua-aegis/core/integrations/rewards/providers/lockr.ts](../../lua-aegis/core/integrations/rewards/providers/lockr.ts)

Pure stub. `verify_completion` always returns `false`. Registered in `PROVIDER_ADAPTERS` as `'Lockr.so'`.

## Suggested adapter shape (pseudocode)

```ts
export const lockr: provider_adapter = {

  id: 'lockr',

  build_redirect_url(cp, click_token, config) {
    return cp.url
  },

  async verify_completion(click_token, returned_hash, config) {
    const cfg = config as { api_key: string }
    if (!returned_hash || returned_hash.length < 8) return false

    // - PRESUMED endpoint shape — needs empirical confirmation on signup. - \\
    const res = await fetch('https://api.lockr.so/v1/verify', {
      method : 'POST',
      headers: {
        'Authorization': `Bearer ${cfg.api_key}`,
        'Content-Type' : 'application/json',
      },
      body   : JSON.stringify({ token: returned_hash }),
    })
    if (!res.ok) return false

    // - try JSON first, fall back to plain-text TRUE/FALSE. - \\
    const ct = res.headers.get('content-type') ?? ''
    if (ct.includes('application/json')) {
      const body = await res.json() as { valid?: boolean }
      return body.valid === true
    }
    const text = (await res.text()).trim().toUpperCase()
    return text === 'TRUE'
  },
}
```

Config shape: `{ api_key: string }` — single REST API key from Settings → API.

## Anti-bypass / known bypasses

Lockr.so is **broadly bypassed** by every major service:
- **bypass.tools** lists Lockr.so under "Executor Key Systems."
- **Zen Bypass** (izen.lol) supports 50+ providers including Lockr.so.
- **BypassUnlock** and **KeyBypass** both list it.
- Public YouTube tutorials exist.

The same caveat as every other provider applies: Lockr's own anti-bypass posture matters less than ours. As long as their server-side single-use verify (assuming it is single-use — unverified) actually deletes the token after one call, a hash that's already been redeemed by a bypass service will return `false` when we call verify.

What we don't know:
- Whether Lockr enforces single-use on verify, or whether the same token can be replayed.
- Whether Lockr offers HMAC-signed callbacks.
- Whether the dashboard has a "callback URL" allowlist.

The Cloudflare layer on Lockr's frontend is heavy (SeleniumBase has open issues failing to clear it), which suggests Lockr cares about scraping but doesn't tell us anything about API hardening on the publisher side.

## Sources

1. [JUNKIE Docs — Lockr.so integration page](https://docs.jnkie.com/integrations/lockr) — confirms `Settings → API → REST API key` flow.
2. [Oreate AI — "Bypassing Lockr.so and Other Link Shorteners"](https://www.oreateai.com/blog/navigating-the-digital-maze-bypassing-lockrso-and-other-link-shorteners/db3dd5ce3c835fd211abe5dc91777e4e) — third-party characterisation.
3. [bypass-tools-web (GitHub)](https://github.com/XxEASTRxX/bypass-tools-web) — Lockr.so listed under "Executor Key Systems."
4. [Zen Bypass (izen.lol)](https://izen.lol/)
5. [BypassUnlock — Supported Websites](https://bypassunlock.com/support-websites)
6. [SeleniumBase issue #3866](https://github.com/seleniumbase/SeleniumBase/issues/3866) — Cloudflare captcha bypass failure on lockr.so.

**Not sources** (unrelated `lockr.io` identity-management company): `docs.lockr.io`, `sso.loc.kr`, `github.com/lockr` — different product, do not conflate.

## Open questions

1. **Actual verify endpoint URL + HTTP method.** Need to sign up and capture a real request.
2. **Auth header format.** `Authorization: Bearer <key>`? `X-Api-Key`? `?api_key=` query?
3. **Response schema.** JSON like Work.ink, plain `TRUE`/`FALSE` like Linkvertise, or something custom?
4. **Hash TTL and single-use semantics.** Does the verify call consume the token?
5. **Callback URL configuration.** Per-link or per-account?
6. **HMAC / signed callbacks.** Some newer providers sign callback redirects so the publisher doesn't have to make an outbound verify call.
7. **Rate limits.**
8. **`lockr.net` vs `lockr.so` relationship.** Affiliate URLs use `lockr.net/r/<ref>`. Are user-facing short links also on `lockr.net`?
9. **Payout reality.** Marketing copy promises crypto + fiat — but trust signals are mixed.
10. **Premium / subscription revenue stream.** Do those events fire the same verify webhook, or a different one?
