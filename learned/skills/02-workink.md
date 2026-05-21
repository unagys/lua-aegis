---
provider           : Work.ink
integration_model  : callback-hash
verify_method      : hash-query+verify-api
needs_callback_url : true
docs_login_required: true
last_verified      : 2026-05-13
---

# Work.ink

## Summary

Work.ink is a monetization-via-ads link-shortener / key-system targeted at the Roblox-script and software-key niches — direct competitor to Linkvertise, positioned as the higher-CPM alternative for Western traffic. It exposes a thin publisher-facing REST surface: visitors complete the on-site ad/captcha flow at `work.ink/<short>`, then Work.ink redirects them back to the publisher's destination URL with the literal placeholder `{TOKEN}` replaced by a freshly minted UUID v4. The publisher exchanges that token server-side at `GET https://work.ink/_api/v2/token/isValid/<token>?deleteToken=<0|1>` to confirm the visitor completed the flow. `?deleteToken=1` makes the token strictly single-use (deleted on first valid check). **No postback / webhook / server callback is documented** — the model is strictly client-driven redirect + server-side pull verification, identical in spirit to Linkvertise's hash but UUID-shaped, per-link configurable, and with richer response metadata (creator IP, link id, expiry).

## Integration model

```
 visitor                 work.ink                      our backend
   │                        │                              │
   │  GET work.ink/<short>  │                              │
   ├───────────────────────►│                              │
   │                        │  (ad / captcha / wait)       │
   │◄───────────────────────┤                              │
   │                        │                              │
   │  302  https://us.example/cb?key=<uuid-v4>             │
   │◄───────────────────────┤                              │
   │                                                       │
   │  GET /cb?key=<uuid-v4> (browser follows redirect)     │
   ├──────────────────────────────────────────────────────►│
   │                                                       │
   │                        ┌─────────────────────────────►│
   │                        │ GET work.ink/_api/v2/token/isValid/<uuid>?deleteToken=1
   │                        │                              │
   │                        │ 200 { "valid": true,         │
   │                        │       "deleted": true,       │
   │                        │       "info": { ... } }      │
   │                        ◄─────────────────────────────┤
   │                                                       │
   │   issue session-key / unlock script                   │
   │◄──────────────────────────────────────────────────────┤
```

**Classification:** `callback-hash` (same family as Linkvertise; we treat it as the same integration model in the modal copy). UUID v4 token vs Linkvertise's 64-hex; JSON response vs plain `TRUE`/`FALSE`. Confirmed by Work.ink's own migration guide ("How-To: Migrating from the Linkvertise Anti-Bypass System to the Work.ink Key System") which contrasts both flows directly.

## Auth model

- **API "token"** — a per-publisher key obtained from the Work.ink dashboard (`dashboard.work.ink` → "For Developers" → "Key System", per their docs page; also surfaced at `/developer → SDK card`). Format is opaque (long alphanumeric); **not the same thing** as the per-link UUID v4 token returned to the user.
- **Important:** the public `GET /_api/v2/token/isValid/<token>` endpoint shown in every Work.ink blog post **does not require an API key in the request** — the token itself is the bearer of legitimacy. The "API key" / "API token" the dashboard exposes is needed for the *other* surfaces (link CRUD via SDK, override-destination, premium subs), **not** for `isValid`. Our config stashing `api_key` is therefore needed only if we later use those surfaces; for pure verify we could ship without it.
- **`single_use` config flag** — boolean, *our*-side config (not Work.ink-side). When `true` our verifier appends `?deleteToken=1`, making the token destroyed upon successful validation; when `false` we omit it and the token remains valid until natural expiry. This interacts with a per-link setting in the Work.ink dashboard: a link configured as single-use upstream will be consumed by Work.ink regardless of our query param.

## API contract

### Endpoint (verify)

```
GET https://work.ink/_api/v2/token/isValid/<TOKEN>
GET https://work.ink/_api/v2/token/isValid/<TOKEN>?deleteToken=1
```

- Method: GET (no body, no auth header).
- `<TOKEN>` = UUID v4 returned to the visitor via `{TOKEN}` placeholder substitution in the destination URL the publisher configured.
- `deleteToken=1` (optional): consume the token on success — subsequent calls return `valid: false`.

### Destination URL with {TOKEN} placeholder

Publisher configures the Work.ink-side destination as, e.g.:

```
https://mysoftware.example.com/validateKey?key={TOKEN}
```

Work.ink performs literal substitution server-side at redirect time; the visitor never sees `{TOKEN}`, only the resolved UUID.

For lua-aegis: the modal already constructs `https://<app>/api/v3/r/<slug>/callback?step=<position>` — append `&key={TOKEN}` when the provider is Work.ink so the UUID arrives as `?key=`.

### Response shape (verbatim from blog.work.ink migration post)

```json
{
  "valid"  : true,
  "deleted": true,
  "info"   : {
    "token"       : "<uuid v4>",
    "createdAt"   : "<iso 8601>",
    "byIp"        : "<ipv4 or ipv6>",
    "linkId"      : "<short string>",
    "expiresAfter": "<iso 8601>"
  }
}
```

Failure / unknown / consumed:

```json
{ "valid": false }
```

(`info` is absent or null when `valid=false`; `deleted` is absent when no deletion occurred — confirm empirically.)

### Token lifetime

- Per-link, publisher-configurable in the dashboard (Work.ink emphasizes this as a differentiator from Linkvertise's fixed 10-second window).
- `info.expiresAfter` carries the upper bound — we should respect it locally (i.e. cache verification result keyed by `linkId`+`token` only until `expiresAfter`).

## Dashboard UI notes

- Sign-in: `auth.work.ink`. Dashboard root: `dashboard.work.ink`.
- Key System docs are *inside* the dashboard ("For Developers" → "Key System"), not on the public marketing site — so the rendered doc page itself **requires login**. The publicly-readable bits live on `blog.work.ink` (migration guide + "Using the Key System" tutorial).
- Each Work.ink link is created from the dashboard with:
  - A *destination URL* (the publisher's callback that receives `?key={TOKEN}`).
  - Optional per-link *single-use* toggle (separate from our `?deleteToken=1`).
  - Optional *custom TTL* on tokens.
- API token / SDK publisher-id surface: `/developer → SDK card`.
- **No documented "postback URL" field anywhere in the dashboard** — verification is pull-only.

## Our adapter — current state

Path: [lua-aegis/core/integrations/rewards/providers/workink.ts](../../lua-aegis/core/integrations/rewards/providers/workink.ts)

| Line | Concern | Verdict |
|------|---------|---------|
| L7 (`id: 'workink'`) | adapter id | **OK** — matches registry key style. |
| L11-15 (`build_redirect_url` returns `cp.url`) | redirect URL | **OK** — Work.ink wraps the destination on *their* side; our adapter only hands the user the work.ink short link the owner pasted. |
| L19 (`if (!returned_hash) return false`) | empty-token guard | **OK but weak** — should also validate UUID-v4 regex before hitting the network. Saves a round trip and rejects obvious garbage. |
| L20-21 (config typing + `single_use` flag) | config shape | **OK** — matches `{ api_key, single_use }` spec. `api_key` is unused by the current verify path (`/_api/v2/token/isValid` is keyless). Acceptable. |
| L22 (URL build with `encodeURIComponent`) | injection-safe | **OK**. |
| L23 (`if (!res.ok) return false`) | HTTP error handling | **wrong: silent_failure** — silently treats 5xx as bypass. Should log; consider retry once on 5xx. |
| L24-25 (JSON parse + valid check) | response parsing | **wrong: discards_useful_metadata** — ignores `deleted` and the whole `info` block. Should: (a) cross-check `info.byIp` against the request client IP at the callback; (b) record `info.linkId` in `reward_completions.raw_response` for audit; (c) record `info.expiresAfter` to enforce single-completion locally. |
| L26 (`return body?.valid === true`) | final return | **OK** — strict equality avoids truthy coercion. |

### Other issues

- No timeout / abort signal — a hung `fetch` to work.ink stalls the verify path. Wrap in `AbortSignal.timeout(5000)`.
- No retry / circuit-breaker.
- No metric / log on success vs failure split — no signal when Work.ink-side breakage spikes our checkpoint-fail rate.

## Suggested adapter shape (pseudocode)

```ts
const __uuidv4_re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const workink: provider_adapter = {

  id: 'workink',

  build_redirect_url(cp /* , click_token, config */) {
    return cp.url
  },

  async verify_completion(_click_token, returned_hash, config) {
    if (!returned_hash || !__uuidv4_re.test(returned_hash)) return false

    const cfg = config as { single_use?: boolean }
    const qs  = cfg.single_use ? '?deleteToken=1' : '?deleteToken=0'
    const url = `https://work.ink/_api/v2/token/isValid/${encodeURIComponent(returned_hash)}${qs}`

    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
      if (!res.ok) {
        console.log(`[ - REWARDS - ] workink verify http_${res.status}`)
        return false
      }
      const body = await res.json() as {
        valid  : boolean
        deleted: boolean
        info?  : { token: string, createdAt: string, byIp: string, linkId: string, expiresAfter: string }
      }
      // - optional cross-check: pass request_ip in, compare body.info.byIp - \\
      // - persist body.info.linkId + body.info.expiresAfter into reward_completions for audit - \\
      return body.valid === true
    } catch (e) {
      console.log(`[ - REWARDS - ] workink verify network_err`, e)
      return false
    }
  },
}
```

## Anti-bypass / known bypasses

Token-based pull verification is *roughly as strong as Linkvertise's hash* — the entire defence is: an attacker can't fabricate a UUID v4 that Work.ink's server agrees with. So bypasses target the *issuance* of a real UUID, not the verify path:

- **`IHaxU/work.ink-bypass`** (Tampermonkey userscript) — opens the Work.ink link in-browser, waits for Cloudflare Turnstile, lets the user solve it, then rides the legitimate redirect. Defeats waitwall ads but Work.ink still *issues* a real token, so server verify passes. From our backend's POV this is indistinguishable from a real completion — no defence available at the verify layer.
- **Greasyfork `work-ink-bypasser` (script 463481)** — intercepts the Work.ink WebSocket `s_monetization` frames. The bypass listens for `payload.payload.token` on the server-side socket, then auto-submits a fabricated `{event: "confirm", token}` `browserExtension` confirmation. This is more aggressive: it short-circuits the ad-watching steps inside Work.ink's own UI. Endpoints touched:
  - `https://redirect-api.work.ink/externalPopups/<uuid>/pageOpened`
  - `https://redirect-api.work.ink/externalPopups/<uuid>/destination`
  Once Work.ink emits the real token, server verify again can't tell.
- **`bypass.city`, `bypass.tools`, FastForward extension** — all do similar client-side flow shortcuts.

**Defence:** all bypass detection has to happen *inside Work.ink* (their bot/risk scoring, Turnstile, userscript detection). Our adapter can only add coarse signal — UA gating at our callback, optional cross-check `info.byIp === request.ip`, and rate-limit per `discord_id`/`script_key` to raise the cost of repeated abuse. Luarmor's policy doc confirms this scope: "we are limited to the APIs provided by advertiser platforms (like Linkvertise hash, work.ink token callback etc...)".

## Sources

1. [Work.ink blog — Migrating from Linkvertise Anti-Bypass to Work.ink Key System](https://blog.work.ink/migrating-from-the-linkvertise-anti-bypass-system-to-the-work-ink-key-system/)
2. [Work.ink blog — Using the Key System to make money with your Software](https://blog.work.ink/using-the-key-system-to-make-money-with-your-software/)
3. [Work.ink blog — Updated Minimum Earnings (Per 1,000 Views)](https://blog.work.ink/updated-minimum-earnings-per-1-000-views/)
4. [Work.ink blog — Introducing the Work.Ink SDK](https://blog.work.ink/introducing-the-work-ink-sdk-monetize-your-software-in-minutes/)
5. [Luarmor docs — Ad System Rewards (Work.ink integration)](https://docs.luarmor.net/ad-system-rewards)
6. [Luarmor docs — Anti-Bypass Policy](https://docs.luarmor.net/ad-system-rewards/anti-bypass-policy)
7. [Greasyfork `work-ink-bypasser` (script 463481)](https://greasyfork.org/en/scripts/463481-work-ink-bypasser/code)
8. [GitHub — `IHaxU/work.ink-bypass`](https://github.com/IHaxU/work.ink-bypass)
9. [Dashboard auth](https://auth.work.ink/) + [dashboard root](https://dashboard.work.ink/)

Login-gated: `dashboard.work.ink/developer` (full Key System docs only render after publisher signup).

## Open questions

- **`?deleteToken=1` failure semantics:** does Work.ink consume the token when `valid=false` (e.g. token already expired) or only when `valid=true`? Public docs don't specify. If it consumes on every call, retry-on-5xx becomes unsafe. Needs empirical test against a sandbox link.
- **`info.byIp` for IPv6:** docs say "IP" but don't specify format. Treat as free-form text and parse with a permissive lib.
- **Rate limits:** no public rate limit numbers for `/_api/v2/token/isValid`. Linkvertise has none documented either; plan for 429 even though it's undocumented.
- **Postback / server-side push:** *not documented anywhere we could find.* Migration guide, "Using the Key System" tutorial, and SDK announcement all describe pull-only verify. Confirm by browsing the dashboard's developer tab when an actual account is available.
- **Per-link vs per-token TTL:** docs say "publisher-configurable TTL" but unclear whether that's set at link-create time or per-token. The response's `info.expiresAfter` suggests per-token but the dashboard UI mention implies per-link default. Test empirically.
- **What does `single_use` toggle mean *in our owner-facing UI*** vs the Work.ink-side toggle? Currently ambiguous — owners may double-toggle without realizing. Surface a single combined control in the credential editor and document explicitly.
- **API key vs token distinction:** our config schema requires `api_key` but the verify path doesn't use it. Document clearly that `api_key` is reserved for future SDK-driven endpoints (link CRUD, destination override) and not load-bearing for verify today.
