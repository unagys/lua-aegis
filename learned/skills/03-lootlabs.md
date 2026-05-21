---
provider           : Lootlabs
integration_model  : postback-url
verify_method      : postback-webhook
needs_callback_url : false
docs_login_required: false
last_verified      : 2026-05-13
---

# Lootlabs

## Summary

**Lootlabs is the one provider in our registry that does NOT use the callback-hash model.** It ships **two** complementary anti-bypass mechanisms: (1) the **Postback API** — a publisher-configured GET callback that Lootlabs fires server-to-server after every completed task with `click_id`, `ip`, and `unique_id`, and (2) the **Redirect API** ("Anti-Bypass Link"), which generates an AES-256 encrypted `&data=` parameter bound to the publisher's key and travels back on the final-destination URL. There is **no public `verify_token(...)` endpoint** like Linkvertise's `anti_bypassing` or Work.ink's `isValid`. Our current adapter implements neither — it just checks `returned_hash.length > 16`, which is trivially bypassed. This is the central gap to close: wire up the Postback API for real S2S verification. **This is also the answer to the user's "ada yang gaperlu return url" observation** — for Lootlabs, the modal should hide the "paste callback URL into provider" panel because Lootlabs's Postback URL is configured *once in the Lootlabs dashboard*, not per-link, and it points to a separate `/api/v3/r/postback/lootlabs` endpoint we'd have to add.

## Integration model

Two valid models on Lootlabs's side, plus our current naive one.

### Model A — Postback API (recommended; what we should use)

```
visitor          lootlabs ad          our backend          our /callback page
  │                  │                    │                       │
  ├── click ────────►│                    │                       │
  │                  │ (user does tasks)  │                       │
  │                  │                    │                       │
  │                  │── GET postback ───►│                       │
  │                  │   ?click_id=<puid> │  store completion     │
  │                  │   &ip=<user_ip>    │  by unique_id         │
  │                  │   &unique_id=<id>  │                       │
  │                  │                    │                       │
  │◄─ redirect to publisher URL ──────────┼──────────────────────►│
  │                                       │                       │
  │── GET /callback?click_id=<puid> ──────┼──────────────────────►│
  │                                       │  look up completion   │
  │                                       │  by click_id; check IP│
```

- `click_id` comes from the `&puid=<click_token>` we attach when building the redirect URL. **Lootlabs echoes whatever value was in `puid` back as `click_id`.**
- `ip` is the user's IP — cross-check against the IP that returns to `/callback`.
- `unique_id` is Lootlabs-generated, single-use idempotency key.

### Model B — Redirect API / `&data=` (crypto-trust)

```
publisher                  lootlabs                          visitor
   │                         │                                 │
   │── POST /url_encryptor ─►│                                 │
   │   {destination_url, ..} │                                 │
   │◄── encrypted blob ──────│                                 │
   │  (Base64-urlencoded)    │                                 │
   │                         │                                 │
   │ embed as ?data=<blob> on lootlabs link                    │
   │                         │                                 │
   │                         │◄── visitor clicks ──────────────│
   │                         │   (completes ads)               │
   │                         │── redirect to dest+&data ──────►│
   │                                                           │
   │◄────── visitor lands on /callback?data=<blob> ────────────│
   │
   │ trust = blob is well-formed AES-256 ciphertext that
   │         decrypts with our api_token-derived key.
```

The "verification" is implicit — only Lootlabs can produce a blob that decrypts cleanly under your key, so a valid decrypt is proof of completion. **There is no server you can ask "is this blob fresh?"** so without further controls the same blob is replayable forever.

### Model C — current adapter (what we ship today)

```
visitor ──► lootlabs ad ──► our /callback?hash=<anything-longer-than-16-chars>
                                                │
                                                ▼
                                       returned_hash.length > 16
                                                │
                                                ▼
                                            return true
```

This is effectively "any string with 17+ characters is valid." Anyone who knows the callback URL can hand-craft a bypass.

## Auth model

- **API token** — 64-character hex, single value per Lootlabs account. Lives in **Lootlabs panel → Profile Settings** (per the API docs and the "How do I get a LootLabs API Key?" article).
- Two presentation modes:
  - `POST` → header `Authorization: Bearer <api_token>`
  - `GET`  → query `?api_token=<api_token>`
- The same token is used for **all** Lootlabs endpoints (content_locker creation, url_encryptor, reports). It's also the **AES-256 key material** for Redirect API encryption.

### `tier_id` (1..4) and `number_of_tasks` (1..5)

Both are creation-time knobs for content-locker links. They affect **revenue + visitor flow**, not verification:

- `tier_id` (advertisement-pool selection):
  - `1` — Trending & Recommended
  - `2` — Gaming Offers & Recommendations
  - `3` — Profit Maximization
  - `4` — Maximum Profit and Software Products (highest CPM; recommended for Roblox script audience)
- `number_of_tasks` — integer 1..5; how many ad-tasks the visitor must clear before being redirected to your URL. More tasks → higher revenue per completion, lower conversion rate.

Neither parameter shows up in the **verification** side of the flow.

## API contract

### Endpoints (verbatim, from `help.lootlabs.gg`)

| Endpoint | Method | Purpose |
|---|---|---|
| `https://creators.lootlabs.gg/api/public/content_locker` | POST/GET | Create a content-locker link |
| `https://creators.lootlabs.gg/api/public/url_encryptor` | POST/GET | Generate AES-256 encrypted `&data=` value for an existing Lootlabs link |
| `https://creators.lootlabs.gg/api/public/reports` | GET | Earnings/stats |
| `<publisher-supplied postback URL>` | GET | Lootlabs → publisher S2S callback on task completion |

### Postback request shape (verbatim from `help.lootlabs.gg/postback-api`)

```
GET https://your-domain.example/your/postback/path
    ?click_id=<value of puid that publisher attached>
    &ip=<user_ip>
    &unique_id=<lootlabs-generated single-use id>
```

- `click_id` = passthrough of whatever the publisher put in `&puid=` on the locker link.
- `ip` = visitor's real IP. *"Useful for detecting fraud or bypass attempts."*
- `unique_id` = single-use idempotency token. *"A unique ID for each completed task. This ensures that you can differentiate between requests and prevent duplicate processing."*
- Setup lives under panel → **Advanced tab → Postback URL**.

### `&data=` token format (Redirect API)

- Output by `POST /url_encryptor`:
  ```json
  { "type": "created", "request_time": 377, "message": "oUxJ2u2ePCkLdIsE80YCcg%3D%3D" }
  ```
- `message` is **AES-256 ciphertext, Base64-encoded, then URL-encoded**. The trailing `%3D%3D` is URL-encoded `==` (Base64 padding).
- Length is **variable** (depends on the encrypted destination URL).
- Mode is **not publicly documented**. Community reverse-engineering suggests AES-256-CBC with PKCS7, but unconfirmed.
- Bound to the publisher's `api_token` — *"the encrypted URL ONLY works with the links created using your key as the encryption is generated per user."*

### `content_locker` body shape

```json
{
  "title"          : "Get Key",
  "url"            : "https://yourkey.example",
  "tier_id"        : 1,
  "number_of_tasks": 3,
  "theme"          : 1,
  "thumbnail"      : "https://i.ytimg.com/.../hqdefault.jpg"
}
```

Response: `{ "type": "created", "message": { "short": "abc123", "loot_url": "https://lootdest.org/abc123" } }`.

### **The verify gap**

There is **no `POST /api/public/verify_token`** or equivalent. The closest thing is the Postback API — which is **push, not pull**: Lootlabs fires it when a task completes, but you cannot ask "given this `unique_id` or this `data` blob, did this complete?" after the fact. This shapes the adapter design (below).

## Dashboard UI notes

- Creator panel: `https://creators.lootlabs.gg/`.
- **Profile Settings** → API token (64-char hex; copy button).
- **Advanced tab** → Postback URL (publisher enters the GET endpoint Lootlabs will hit), Redirect API encryption settings.
- Content-locker creator UI also exposes `tier_id` (dropdown of 4 options) and `number_of_tasks` (1..5).

**For our owner-facing modal:** surface `api_token` (mandatory), `default_tier_id` (default 4 for Roblox audience), `default_number_of_tasks` (default 3), and **hide the "paste callback URL into provider" panel** that Linkvertise/Work.ink show. Instead, show a separate "Postback URL" panel pointing at our `/api/v3/r/postback/lootlabs/<account_id>` endpoint and instruct the owner to paste THAT into Lootlabs's Advanced tab.

## Our adapter — current state

Path: [lua-aegis/core/integrations/rewards/providers/lootlabs.ts](../../lua-aegis/core/integrations/rewards/providers/lootlabs.ts)

```ts
 9	export const lootlabs: provider_adapter = {
10	  id: 'lootlabs',
11	
13	  build_redirect_url(cp /* , click_token, config */) {
15	    return cp.url
17	  },
18	
19	  async verify_completion(_click_token, returned_hash /* , config */) {
21	    return returned_hash != null && returned_hash.length > 16
23	  },
25	}
```

### Audit findings

- **L13–L17 `build_redirect_url`** — **wrong: not_using_postback_puid.** We return `cp.url` unchanged. To enable postback verification we'd need to append `&puid=<click_token>` so Lootlabs can echo it back as `click_id`. Without `puid`, the Postback API is useless to us (we can't correlate the inbound postback with the user session).
- **L19–L23 `verify_completion`** — **wrong: trivial_length_check.** The check `returned_hash.length > 16` accepts any 17+ char string. A trivial bypass tool can satisfy this by writing `?hash=AAAAAAAAAAAAAAAAA` into the URL bar. The comments above the function acknowledge this is a placeholder pending a real verify endpoint — but:
  - Lootlabs **never released a synchronous verify endpoint** and likely never will — their model is asymmetric (push postback + crypto-trust).
  - The "swap this for the real call later" comment has aged badly.
- **`_click_token` ignored** — we receive the click_token but never use it. With postback wired up, this becomes the lookup key (`click_id` in the inbound postback).
- **No `config` use** — we don't read `api_token`, so we can't decrypt the `&data=` blob even if we wanted to.

The file as it stands is a stub masquerading as an adapter. Closing the gap means picking Model A (postback) — the path forward.

## Suggested adapter shape (pseudocode)

```ts
type lootlabs_config = {
  api_token              : string                    // 64-hex
  default_tier_id?       : 1 | 2 | 3 | 4
  default_number_of_tasks?: 1 | 2 | 3 | 4 | 5
  postback_enabled?      : boolean                   // owner opt-in to S2S verify
}

export const lootlabs: provider_adapter = {

  id: 'lootlabs',

  build_redirect_url(cp, click_token, config) {
    // - attach &puid=<click_token> so lootlabs echoes it back as click_id - \\
    const sep = cp.url.includes('?') ? '&' : '?'
    return `${cp.url}${sep}puid=${encodeURIComponent(click_token)}`
  },

  async verify_completion(click_token, returned_hash, config) {
    const cfg = config as lootlabs_config

    // - Model A: postback (preferred when owner has it configured) - \\
    if (cfg.postback_enabled) {
      const row = await postback_dal.find_by_click_id(click_token)
      if (!row)                            return false
      if (row.consumed_at)                 return false
      if (Date.now() - +row.created_at > 600_000) return false // 10min ttl
      await postback_dal.mark_consumed(row.id)
      return true
    }

    // - Model B (fallback): validate the &data= blob format - \\
    if (!returned_hash) return false
    if (returned_hash.length < 24) return false
    if (!/^[A-Za-z0-9+/=%]+$/.test(returned_hash)) return false
    // optional: attempt AES-256-CBC decrypt with key derived from api_token
    return true  // weak — only acceptable as fallback
  },
}
```

Postback intake route (new — would need to be added):

```ts
// app/api/v3/r/postback/lootlabs/[account_id]/route.ts
export async function GET(req: NextRequest, { params }: { params: Promise<{ account_id: string }> }) {
  const { searchParams } = new URL(req.url)
  const click_id  = searchParams.get('click_id')   // = our click_token
  const ip        = searchParams.get('ip')
  const unique_id = searchParams.get('unique_id')
  if (!click_id || !unique_id) return new Response('bad', { status: 400 })
  await postback_dal.insert_or_ignore({ click_id, ip, unique_id, account_id: (await params).account_id })
  return new Response('ok')
}
```

This is the **new endpoint** the modal would show for Lootlabs ("paste this into Lootlabs's Postback URL field") instead of the per-checkpoint `/api/v3/r/<slug>/callback?step=N` we show for Linkvertise/Work.ink.

## Anti-bypass / known bypasses

The bypass ecosystem against Lootlabs is large and mature:

- **`kbdevs/lootlabs-antibypass`** — Cloudflare Worker that gates the publisher's destination URL. Signals: referrer must be `lootlabs.gg`, timing (too-fast/too-slow), per-IP correlation, Redirect API integration. Closed-source for the actual Worker code (paid setup), but the README enumerates the defense set — and it doesn't bother with a "verify endpoint" call **because there isn't one**, which corroborates our finding.
- **`ltseverydayyou/uuuuuuu` Tampermonkey script** — userscript that watches Lootlabs domains (`lootdest.org`, `loot-link.com`, etc.) and skips the ad flow client-side, then hand-crafts the redirect URL.
- **`bypass-vip/bypass.vip`** — generic bypass aggregator (Linkvertise, Work.ink, Lootlabs, others).
- **`XxEASTRxX/bypass-tools-web`** — web tool + browser extension covering "Linkvertise, LootLabs, Work.ink, Delta key & 50+ more."
- **`sang765/ReBypass`** — fork of bypass-vip; hashes-aware.
- **`izen.lol`** — hosted bypass-as-a-service.
- **Greasy Fork `487969-lootdest-loot-link-lootlabs-bypass`** — open userscript.

**What this means for our trivial length-check adapter:** every one of the above bypass tools produces a redirect that includes some hash-shaped placeholder (or no hash at all). With `length > 16`, we accept **any** of them as long as the URL bar contains 17+ chars. The fix is non-optional if Lootlabs is to be a real provider for paying owners.

**With postback wired up:** bypass tools that skip Lootlabs client-side will produce **no postback** at all — the only way to trigger postback is to actually clear the ad-tasks on Lootlabs's side. This is the single biggest hardening win available to us.

## Sources

- [Postback API | LootLabs](https://help.lootlabs.gg/en/article/postback-api-1ndz3i2/)
- [LootLabs Redirect API (Anti-Bypass) | LootLabs](https://help.lootlabs.gg/en/article/lootlabs-redirect-api-anti-bypass-9o0tky/)
- [LootLabs API Documentation | LootLabs](https://help.lootlabs.gg/en/article/lootlabs-api-documentation-1k0hn73/)
- [LootLabs Statistics API | LootLabs](https://help.lootlabs.gg/en/article/lootlabs-statistics-api-8fdf3a/)
- [API & Documentation index | LootLabs](https://help.lootlabs.gg/en/category/api-documentation-1vutrk2/)
- [kbdevs/lootlabs-antibypass (GitHub)](https://github.com/kbdevs/lootlabs-antibypass)
- [bypass-vip/bypass.vip (GitHub)](https://github.com/bypass-vip/bypass.vip)
- [LootLabs creators panel](https://creators.lootlabs.gg/)

## Open questions

This section is intentionally long — Lootlabs publishes the least technical detail of the three providers we ship adapters for.

1. **What's the exact AES mode for the Redirect API `&data=` blob?** Docs say "AES-256" with no further specification. Community RE points at CBC/PKCS7, unconfirmed.
2. **How is the AES key derived from `api_token`?** Direct UTF-8 bytes truncated to 32? PBKDF2? SHA-256? Without this, Model B decryption is impossible.
3. **Is the encrypted blob ever rotated for a given destination URL?** If deterministic per `(api_token, destination_url)` we have a replay window of infinity.
4. **Does the Postback API include a timestamp?** Docs list only `click_id`/`ip`/`unique_id` — no `created_at`. If absent, we record receive-time as the freshness anchor.
5. **What HTTP status / body does Lootlabs expect from a postback handler?** Docs don't say. Probably any 2xx works.
6. **Postback retry behavior — does Lootlabs retry on non-2xx?** Critical for idempotency design.
7. **Is the postback signed at all?** No mention of HMAC or shared secret. Anyone who learns the URL can forge postbacks. Workaround: include a per-credential random path component (`/api/v3/r/postback/lootlabs/<random_path_token>`) — security through unguessable URLs.
8. **Is `unique_id` unique globally per Lootlabs account, per link, or per session?** Determines what column to apply UNIQUE constraint to.
9. **Does Lootlabs fire postback on partial-task completion or only after `number_of_tasks` is fully cleared?** Affects whether `number_of_tasks > 1` is safe.
10. **Will Lootlabs ever publish a synchronous verify endpoint?** Worth asking support. The Linkvertise/Work.ink pattern is industry-standard.
11. **Are `loot-link.com`, `lootdest.org`, `lootdest.com` all the same backend?** Bypass scripts treat them interchangeably. Our UA / referer checks should accept all.
12. **Is there a way to test postback delivery without driving real traffic?** Lootlabs panel probably has a "Send test postback" button — needs confirmation.
13. **What's the actual rate-limit on `/url_encryptor`?** Not documented.
14. **Does the encrypted `&data=` parameter survive browser back/refresh?** Need to confirm caching behavior.
