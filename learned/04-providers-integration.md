# 04 — Provider integration specs (wire formats)

The most critical file for backend implementation — these are the **exact wire formats** that the `lua-aegis` backend has to speak to verify checkpoint completion. All info below is verbatim from official provider docs or quoted from JUNKIE/Work.ink/Luarmor's migration guides.

---

## Linkvertise (verbatim from `publisher.linkvertise.com/documentations/Anti_Bypass_Documentation.pdf`)

### Scope warnings

> *Warning: This ONLY works for Target-Links NOT Paste-Links. Do not activate this unless you have built out the backend, otherwise your visitors might not be able to access the target. This affects ALL your links.*

### Wire format

Linkvertise appends `?hash=<64-char>` to the target URL on successful ad completion. Example:

```
target before: https://yourlink.com/abcdef
target after:  https://yourlink.com/abcdef?hash=f836af77649b195e92aaf46fd7aa397993a6fe985a03289f98beae12c267f9f3
```

### Hash lifetime

> *"The string value of the hash will be generated once the visitor has completed the ad-step and would be redirected to your page. At this instant the hash is stored on our side for 10 seconds."*

**Hash is valid for ONLY 10 seconds.**

### Verify endpoint

```
POST https://publisher.linkvertise.com/api/v1/anti_bypassing
     ?token=<auth_token>
     &hash=<hash>
```

Both query params required. `token` and `hash` are each **64-char strings**.

The auth token is generated in the Linkvertise dashboard: Settings → enable "Anti-Bypassing" → copy token.

### Responses

| token | hash | response | meaning |
|---|---|---|---|
| WRONG | WRONG_HASH | `"Invalid token."` | Authentication token not valid. |
| WRONG | CORRECT_HASH | `"Invalid token."` | Authentication token not valid. |
| CORRECT | WRONG_HASH | `FALSE` | Hash could not be found. |
| CORRECT | CORRECT_HASH | `TRUE` | **Hash was found and deleted.** (single-use) |

> *"If you have used your authentication token correctly and we can find the hash we return TRUE and delete the hash. This means you can only verify the hash once!"*

### Visualization (from the PDF user-flow diagram)

```
User requests           User completes      new extended target            User requests
DetailPage  ───────►    Ads          ───►   (https://yourlink.com/abcdef   your site
                                              ?hash=RANDOM_HASH)         with hash
                                                                              │
                                              Hash stored 10 sec              ▼
                                                                       YOUR_CUSTOM_BACKEND_LOGIC
                                                                       (take hash from user request
                                                                        + your personal api-token
                                                                        and check against LINKVERTISE-CODE)
                                                                              │
                                                            request to        │
                                                            validate hash     │
                                                                              ▼
                                                                       Hash storage handler
                                                                              │
                                                                       hash found, deleted
                                                                              │
                                                                              ▼
                                                                       returns TRUE
```

### Required config in lua-aegis Integration

```ts
{
  publisher_id        : string,   // e.g. extracted from <script>linkvertise(123456, ...)</script>
  anti_bypass_token   : string    // 64-char hex
}
```

---

## Work.ink

### Wire format

Work.ink redirects user to publisher's URL with `{TOKEN}` placeholder filled in. Token format = **UUID v4** (standardized, not custom hex — cheaper to store).

### Verify endpoint

```
GET https://work.ink/_api/v2/token/isValid/<token>?deleteToken=1
```

The `deleteToken=1` query is **optional** — include for single-use, omit for multi-use.

### Response (verbatim from work.ink developer docs)

```json
{
  "valid": true,
  "deleted": true,
  "info": {
    "token": "<uuid>",
    "createdAt": "<iso>",
    "byIp": "<ip>",
    "linkId": "<id>",
    "expiresAfter": "<iso>"
  }
}
```

### NodeJS sample (verbatim from work.ink blog)

```javascript
async function verifyHash(hash, singleUse) {
  let singleUseParameter = "";
  if (singleUse) singleUseParameter = "?deleteToken=1";

  const response = await fetch(
    `https://work.ink/_api/v2/token/isValid/${token}${singleUseParameter}`
  );

  const data = await response.json();
  return data.valid;
}
```

### Differences vs Linkvertise (Work.ink emphasizes)

- **Per-link control** (not all-or-nothing).
- **Custom TTL** per token.
- **Multi-use option** (publisher-controlled via `?deleteToken=1` toggle).
- **UUID v4** vs Linkvertise's 64-char string (cheaper to store).
- **IP returned in response** → publisher can cross-check against client IP.

### Required config in lua-aegis Integration

```ts
{
  api_key     : string,    // for management endpoints
  single_use  : boolean    // whether to call ?deleteToken=1 on verify
}
```

---

## Lootlabs

Two complementary APIs: **URL Encryptor** (publisher creates protected links) + **Content Locker** (publisher creates ad-locked content pages) + **Statistics** (reporting).

### URL Encryptor

```
POST https://creators.lootlabs.gg/api/public/url_encryptor
Headers: Authorization: Bearer <64-char hex API token>
Body:    { "destination_url": "https://target.com/page", "api_token": "..." }
```

**Successful response:**
```json
{
  "type": "created",
  "request_time": 377,
  "message": "oUxJ2u2ePCkLdIsE80YCcg%3D%3D"
}
```

The returned `message` is the URL-encoded encrypted Base64 token. Use it as `?data=<message>` on your redirect endpoint.

**Encryption:** AES-256, key derived from `api_token`. The encrypted URL is **bound to that specific publisher's key** — only the original publisher can decrypt/verify.

### Content Locker

```
POST https://creators.lootlabs.gg/api/public/content_locker
Headers: Authorization: Bearer <token>
Body: {
  "title"          : "Get Key",          // ≤30 chars
  "url"            : "https://yourkey.example",
  "tier_id"        : 1,                   // 1=Trending, 2=Gaming, 3=Profit Max, 4=Software Products
  "number_of_tasks": 3,                   // 1..5
  "theme"          : 1,                   // optional; 1=Classic, 2=Sims, 3=Minecraft, 4=GTA, 5=Space
  "thumbnail"      : "https://i.ytimg.com/.../hqdefault.jpg"
}
```

**Response:**
```json
{
  "type"   : "created",
  "message": { "short": "abc123", "loot_url": "https://lootdest.org/abc123" }
}
```

### Auth model

API token (64 hex hex), two ways:
- POST → header `Authorization: Bearer <token>`
- GET → query `?api_token=<token>`

### Statistics

```
GET https://creators.lootlabs.gg/api/public/reports
  ?api_token=<token>
  &from_date=YYYY-MM-DD
  &to_date=YYYY-MM-DD
  &columns=gross_requests,net_requests,total_impressions,total_revenue
  &group_by=feed|country|sub_id|date
  &feeds=<feed_id>,...
```

**Response:**
```json
{
  "type": "fetched",
  "message": {
    "columns"  : ["gross_requests","net_requests"],
    "count"    : 1,
    "results"  : [{ "gross_requests": 0, "net_requests": 0, "feed": 000 }],
    "group_by" : "feed",
    "from_date": "2024-11-11",
    "to_date"  : "2024-11-17",
    "feeds"    : ["000"]
  }
}
```

### Required config in lua-aegis Integration

```ts
{
  api_token              : string,   // 64 hex
  default_tier_id        : 1 | 2 | 3 | 4,
  default_number_of_tasks: 1 | 2 | 3 | 4 | 5
}
```

---

## Other providers (Lockr, ShrtFly, ShortJambo, Cuty.io, ShrinkEarn)

JUNKIE supports them but they don't differ structurally — each is a URL shortener with an "anti-bypass token" or "API key" that the publisher uses to verify. Pattern is **always one of**:

- Server-side POST/GET with `?token=<verifier>&hash=<click_token>` style.
- Single-use vs multi-use determined by query param or by service config.
- 10-300 second hash lifetime.
- Some return JSON, some return literal `TRUE`/`FALSE`.

## Generic Provider Adapter interface for lua-aegis

```ts
interface ProviderAdapter {
  // - render the "go to ad" URL for the user (with our random click_token embedded) - \\
  build_redirect_url(checkpoint_id: string, click_token: string): string

  // - server-side verify after user redirected back. returns true=completed, false=bypass-detected. - \\
  verify_completion(
    click_token: string,
    returned_hash: string,
    config: object,
  ): Promise<boolean>

  // - optional: pull provider-side analytics. - \\
  fetch_stats?(
    config: object,
    range: { from: Date, to: Date },
  ): Promise<ProviderStats>
}
```

Then implement 8 adapters (one per provider) sharing the same shape. **Day-one ship just Linkvertise + Work.ink + Lootlabs.** The other 5 are similar to one of those three.
