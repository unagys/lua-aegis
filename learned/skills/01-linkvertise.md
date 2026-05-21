---
provider           : Linkvertise
integration_model  : callback-hash
verify_method      : hash-query+verify-api
needs_callback_url : true
docs_login_required: true
last_verified      : 2026-05-13
---

# Linkvertise

## Summary
Linkvertise is a German-origin ad-locking URL shortener that pays publishers for visitors who complete one or more ad steps before reaching a destination. Publishers paste a Linkvertise short link into a Roblox-style "go through this checkpoint" flow; once the visitor finishes the ad, Linkvertise 302s them back to the publisher's target URL with a single-use `?hash=<64-hex>` appended. The publisher's backend then calls `POST publisher.linkvertise.com/api/v1/anti_bypassing` with that hash plus an account-level `token` to confirm the visit was real. The headline gotcha is the **10-second hash-validity window** — anything in our `/callback` middleware that adds latency (DB writes, slow DAL calls, deep auth checks) can cause silent `FALSE` responses even on legitimate completions. Anti-Bypass is also **account-wide**, not per-link: flipping it on retroactively forces every Linkvertise link the owner ever made to demand backend verification.

## Integration model

This is a **callback-hash** integration — there is no server-to-server postback. Linkvertise puts the proof in the visitor's redirect URL and trusts the publisher's backend to round-trip it through their verify API before serving the reward.

```
Visitor                 lua-aegis              Linkvertise             Our /callback
   │                      │                         │                       │
   │ GET /reward/step1    │                         │                       │
   ├─────────────────────►│                         │                       │
   │  302 → cp.url        │                         │                       │
   │◄─────────────────────┤                         │                       │
   │                                                │                       │
   │ GET linkvertise.com/<short>                    │                       │
   ├───────────────────────────────────────────────►│                       │
   │      [user watches ad / clicks through]        │                       │
   │                                                │ generate hash;        │
   │                                                │ store 10s             │
   │  302 → our_target_url?hash=<64hex>             │                       │
   │◄───────────────────────────────────────────────┤                       │
   │                                                                        │
   │ GET /callback?click_token=...&hash=<64hex>                              │
   ├───────────────────────────────────────────────────────────────────────►│
   │                                                                        │
   │                       │   POST /api/v1/anti_bypassing?token=&hash=     │
   │                       ├───────────────────────►│                       │
   │                       │      body: "TRUE"      │ delete hash           │
   │                       │◄───────────────────────┤                       │
   │                                                                        │
   │  302 → next step / unlock                                              │
   │◄───────────────────────────────────────────────────────────────────────┤
```

Why this is callback-hash, not postback:
- The proof rides in the **user-facing redirect query string**, not a separate HTTPS POST from Linkvertise to us.
- The verify call is **publisher → Linkvertise**, not the other way around.
- The hash is **single-use** and **TTL-bound (10s)** — those constraints exist precisely because the channel is the user's browser, which is replayable.

## Auth model

Linkvertise issues one **`Anti-Bypass token`** per publisher account (64-char hex string). Owner flow:

1. Log into `publisher.linkvertise.com`.
2. Navigate to **Settings → Anti-Bypassing** (URL hint: `publisher.linkvertise.com/dashboard#account`).
3. Check the "Anti-Bypassing" toggle. Linkvertise generates the token.
4. Copy the token (64-hex).
5. In our admin UI: paste under **Edit Checkpoint → Linkvertise Settings → Anti-Bypass token**. Stored in `reward_checkpoints.provider_token` (or fallback `reward_provider_credentials.config.anti_bypass_token`).

We also store the `publisher_id` (the integer passed to the inline `linkvertise(<id>, {...})` JS snippet) for analytics/UI cross-reference, but it's **not used in the verify call** — only the token + hash are.

Important: enabling Anti-Bypass on the Linkvertise side flips the requirement for **every link on that account**, retroactively. Owners with existing live links must coordinate the toggle with backend readiness, otherwise their old links break for end users until the publisher backend implements verify.

## API contract

Endpoint:

```
POST https://publisher.linkvertise.com/api/v1/anti_bypassing
     ?token=<64-hex auth_token>
     &hash=<64-hex returned_hash>
```

- Method: `POST`. No request body required; both fields ride in the query string.
- Both `token` and `hash` are **64-character strings** (treat as opaque; observed hex but docs say "string").
- Hash lifetime: **10 seconds** from the moment Linkvertise 302s the visitor back.
- Hash is **single-use** — a successful verify deletes it server-side; a second call with the same hash returns `FALSE`.

Response (plain text body — not JSON):

| Token     | Hash          | Body            | Meaning |
|-----------|---------------|-----------------|---------|
| WRONG     | any           | `Invalid token.`| Bad auth token. |
| CORRECT   | WRONG/UNKNOWN | `FALSE`         | Hash not found (bypassed, expired, or never issued). |
| CORRECT   | CORRECT       | `TRUE`          | Hash found and **deleted** (single-use). |

Public rate limits are **not documented**. Empirically the verify endpoint is rarely the bottleneck — the 10s hash window is the dominant constraint, since each click is at most one verify call. Be defensive: treat any non-2xx HTTP as `false` (don't throw), and don't retry — the hash will already be consumed or expired on the second attempt.

## Dashboard UI notes

Where the owner does each step inside Linkvertise:

- **Enable Anti-Bypass**: `publisher.linkvertise.com` → top-right account menu → **Settings** → "Anti-Bypassing" checkbox. Token appears immediately below the checkbox once enabled.
- **Set target URL on a link**: per-link edit page. The "target URL" field is where the owner pastes **our `/callback` endpoint** — currently `https://<app>/api/v3/r/<slug>/callback?step=<position>` from the edit-checkpoint modal. Linkvertise appends `?hash=...` (or `&hash=...` if our URL already has query params).
- **Publisher ID**: visible inside the "Full Script API" tab as the integer in `<script>linkvertise(123456, {...})</script>`. We capture it for reference only.

Common owner mistakes (and the failure modes they produce in our pipeline):

1. **Using a Paste-Link instead of a Target-Link.** Anti-Bypass is **not supported on Paste-Links**. Symptom: no `?hash=` ever arrives at `/callback`. Verify returns `false`. Fix: re-create as a Target-Link.
2. **Enabling Anti-Bypass before the backend is ready.** Affects ALL links on the account. Symptom: legitimate users hit `false` at `/callback` because the backend isn't wired up yet. Fix: only flip the toggle once the credential is saved in lua-aegis and the rule is active.
3. **Slow middleware violating the 10s window.** Symptom: low but non-zero `false` rate that correlates with API p99 latency. Fix: keep `/callback` lean — verify call first, DB writes second.
4. **Same hash double-submitted** (browser back/refresh on the redirect page). Second call returns `false` because the hash was already deleted. Our `reward_completions (click_id, checkpoint_id) UNIQUE` constraint already catches this — surface "already redeemed" to the user, not "bypass detected".
5. **Token leaked / rotated.** Linkvertise lets the owner regenerate the token; old token starts returning `Invalid token.` Surface this prominently in the admin UI ("Linkvertise verify returning Invalid token — re-paste the token").

## Our adapter — current state

Path: [lua-aegis/core/integrations/rewards/providers/linkvertise.ts](../../lua-aegis/core/integrations/rewards/providers/linkvertise.ts)

### `build_redirect_url` (lines 14-18)
**OK.** Returns `cp.url` unchanged. Correct for Linkvertise — the owner-pasted short link already contains all the link identity Linkvertise needs, and the callback URL is set on the Linkvertise side (not by us). `click_token` and `config` are intentionally unused.

The `click_token → returned_hash` correlation happens via the cookie set at `/api/v3/r/<slug>/start` (`__aegis_rwd_ct_<slug>`) — the static callback URL in the modal doesn't need a per-visitor query param.

### `verify_completion` (lines 20-34)
- Line 22-23 (`anti_bypass_token` + `returned_hash` presence check): **OK.** Early-out saves a wasted API call.
- Lines 25-27 (URL construction): **OK.** Matches the documented endpoint and query-string format exactly. Both values are `encodeURIComponent`-wrapped.
- Line 29 (`fetch(url, { method: 'POST' })`): **wrong: no timeout.** The 10s hash window means a stuck connection should fail fast — wrap in `AbortController` with ~3s timeout.
- Line 30 (`if (!res.ok) return false`): **wrong: hides `Invalid token.` case.** Linkvertise returns `200 OK` with body `Invalid token.` when the auth token is bad. Currently we treat it the same as a real bypass. Recommend: detect `Invalid token.` separately and log it loudly so ops sees it in the admin UI before users complain.
- Lines 31-32 (body parse): **OK.** Trim + uppercase + strict equality on `'TRUE'` exactly matches the documented response.

### Suggested concrete fixes
1. Add a `~3s` `AbortController` timeout on the fetch.
2. Branch on `body.trim()` — `'TRUE'` → success, `'FALSE'` → bypass (normal), `'Invalid token.'` → emit a structured admin warning + `false`.

## Suggested adapter shape (pseudocode)

```ts
// - 10s hash window — abort fast on slow upstream - \\
async verify_completion(click_token, returned_hash, config) {
  const cfg = config as { anti_bypass_token?: string }
  if (!cfg.anti_bypass_token || !returned_hash) return false

  const ac = new AbortController()
  const t  = setTimeout(() => ac.abort(), 3000)

  try {
    const url = `https://publisher.linkvertise.com/api/v1/anti_bypassing`
              + `?token=${encodeURIComponent(cfg.anti_bypass_token)}`
              + `&hash=${encodeURIComponent(returned_hash)}`
    const res  = await fetch(url, { method: 'POST', signal: ac.signal })
    const body = (await res.text()).trim()

    if (body === 'TRUE')          return true
    if (body === 'FALSE')         return false
    if (body.toUpperCase().startsWith('INVALID TOKEN')) {
      console.log(`[ - REWARDS - ] linkvertise: invalid token (click_token=${click_token})`)
      return false
    }
    console.log(`[ - REWARDS - ] linkvertise: unexpected body "${body}"`)
    return false
  } catch {
    return false
  } finally {
    clearTimeout(t)
  }
}
```

## Anti-bypass / known bypasses

The 10-second single-use hash window is Linkvertise's main defensive primitive. Bypasses in the wild fall into three buckets:

1. **Userscript fetch hooks (Tampermonkey)** — intercept the page's network calls to the Linkvertise REST internal endpoints (`/api/v1/redirect/link/<id>/captcha`, `/countdown_impression`, `/todo_impression`, `/target`) and skip the timer. Confirmed in repos:
   - `phiberber/linkvertise-bypass` (~4 stars; "automatically fetches LinkVertise REST to find the target URL").
   - `ambozz/linkvertise-bypass` (~19 stars; archived 2023-05-31).
   - `rootacc3ss/bypass-userscripts` (~7 stars; proxies through paid `bypass.vip` API).
2. **Server-side scrapers** — Python scripts like `xcscxr/linkvertise-bypass` and `jonathanlin0/Linkvertise-Bypass-Bot` (~25 stars) chain `/api/v1/redirect/link/static/<id>` → `/api/v1/account` (for `X-Linkvertise-UT` user token) → `/api/v1/redirect/link/<id>/target?serial=<base64>` to retrieve the underlying URL without ever rendering the ad page. These do **not** produce a valid `?hash=` — they fetch the target URL directly, skipping the entire `/callback` step. So the Anti-Bypass system still rejects them (`verify` returns `false` because no hash was ever issued).
3. **Web-app bypass services** — `bypass.city`, `bypass.vip`, `bypass.tools`, `bypassunlock.com`. Same pattern: scrape the target URL via the internal REST, no hash ever materialises.

Luarmor's public anti-bypass docs note that bypassed completions are **<2% of overall ad traffic** when Linkvertise Anti-Bypass is enabled, and that the major remaining leakage comes from premium userscripts that exhaust real-browser sessions.

**What this means for us:** the hash window itself is sufficient to block all current public bypassers — none of them produce a real hash. The only remaining attack surface is a determined user running a full headless browser through the ad flow, which costs more (in time + CPU) than the ad payout, so it's economically irrational at scale.

## Sources

- [Anti Bypass Documentation (official PDF)](https://publisher.linkvertise.com/documentations/Anti_Bypass_Documentation.pdf) — primary source; binary PDF transcribed verbatim in `learned/04-providers-integration.md`.
- [Linkvertise Publisher landing](https://publisher.linkvertise.com/) — dashboard root (login required for Settings/Anti-Bypassing screen).
- [Luarmor — Ad System (Rewards)](https://docs.luarmor.net/ad-system-rewards) — third-party integration walkthrough.
- [Luarmor — Anti-Bypass Policy](https://docs.luarmor.net/ad-system-rewards/anti-bypass-policy) — operational notes on detection rates, "<2% bypass" stat.
- [Work.ink migration blog: Linkvertise → Work.ink Key System](https://blog.work.ink/migrating-from-the-linkvertise-anti-bypass-system-to-the-work-ink-key-system/) — competitor's critique of the Linkvertise Anti-Bypass model.
- [JUNKIE docs](https://docs.jnkie.com/) — third-party publisher service confirms dashboard path and `<script>linkvertise(123456, ...)</script>` for publisher_id extraction.
- [phiberber/linkvertise-bypass](https://github.com/phiberber/linkvertise-bypass) — bypass userscript.
- [ambozz/linkvertise-bypass](https://github.com/ambozz/linkvertise-bypass) — bypass userscript, archived 2023.
- [jonathanlin0/Linkvertise-Bypass-Bot](https://github.com/jonathanlin0/Linkvertise-Bypass-Bot) — Python bypass, documents internal endpoints.
- [xcscxr/linkvertise-bypass](https://github.com/xcscxr/linkvertise-bypass) — Python bypass exposing `X-Linkvertise-UT` user token chain.

Login-gated: `publisher.linkvertise.com/documentation` (returns 403 to unauthenticated fetches; full docs only visible after publisher signup).

## Open questions

1. **Exact rate limits on `/api/v1/anti_bypassing`** — not in any public source. Inferring "no practical limit at our scale" because one click = one verify call. Should add metrics on 429s in production.
2. **Does the Anti-Bypass token rotate automatically?** Unclear from docs. Owners can manually regenerate via the same Settings panel, but there is no documented auto-rotation. Treat the token as long-lived but watch for `Invalid token.` body as the canary.
3. **Behavior when verify is called twice with the same hash within the 10s window** — official docs say the hash is deleted on the first `TRUE` response, implying the second call returns `FALSE`. Not separately confirmed.
4. **Whether `Invalid token.` includes the trailing period in all cases** — transcribed with period in the PDF; would be safer to match on `body.toUpperCase().startsWith('INVALID TOKEN')` rather than strict equality.
5. **Concurrent-verify safety** — if two of our worker pods both receive `/callback?hash=X` (e.g. user double-clicks), do both calls race at Linkvertise? Documented behavior is "first wins, second sees FALSE" — but we should not rely on this for idempotency. The `reward_completions UNIQUE` DB constraint is the authoritative gate.
6. **Postback / server-to-server callback alternative** — searched explicitly; **no evidence Linkvertise offers one.** The hash-callback model is the only documented integration path. Confirmed by Luarmor's docs framing it the same way.
