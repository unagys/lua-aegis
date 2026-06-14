# Pet Finder (`/api/v1/pet_finder`)

A server-finder for Roblox games. The in-game hub reports the wild pets currently in **its own**
server, and queries for **other** servers that hold a target pet, so a player can one-click teleport
into a server that has what they want.

Two endpoints, both **HTTP GET**. `sync` is a write-on-GET on purpose — the in-game client does its
writes over GET.

- `GET /api/v1/pet_finder/sync` — report this server's pets (write).
- `GET /api/v1/pet_finder/get` — list servers that have a target pet (read).

Host: **`api.luaegis.net`**. The hub sets its base URL to `https://api.luaegis.net/api` and appends
`/v1/pet_finder/...`.

---

## How it works

```
hub (Roblox server)                         lua-aegis (api.luaegis.net)
───────────────────                         ───────────────────────────
aegis_seal(payload) ──► ?k=<key>&d=<sealed> ──► middleware (no-store, host route)
                                                  └─► controller
                                                        1. Redis up?            (else: off)
                                                        2. rate-limit (k, job)
                                                        3. key valid?           (Redis cache → DB)
                                                        4. pf_open(d)           (AK1 → HMAC → nonce)
                                                        5. clamp + store/query  (Redis only)
   table ◄── aegis_open(body) ◄── sealed body ◄────────  pf_seal(result)
```

Everything that touches the hot path lives in **Redis** — there is no pet data in Postgres. The only
time the database is read is to confirm a `k` is a real key, and that result is cached. See
[Egress](#egress) below.

### Storage (Redis only, ~120s TTL)

`core/cache/pet_finder_store.ts`. All keys are prefixed `pf:`.

| Key | Type | Holds | TTL |
|---|---|---|---|
| `pf:srv:<job_id>` | string (JSON) | `{place_id, players, max_players, pets[], updated_at_ms}` | `SET EX 120`, refreshed on each sync |
| `pf:n:<place_id>:<name_hash>` | sorted set | `member = job_id`, `score = ms` — index by pet **name** | `EXPIRE 180` + trimmed by score each sync |
| `pf:t:<place_id>:<tier_hash>` | sorted set | `member = job_id`, `score = ms` — index by pet **tier** | same |
| `pf:rl:<action>:<bucket>` | counter | rate-limit window | seconds |
| `pf:keyok:<keyhash>` | string `"1"`/`"0"` | cached key-validity verdict | 300 / 60 |
| `pf:keyck:budget` | counter | global cache-miss validation budget | 60 |
| `nonce:pf_sync\|pf_get:<n>` | counter | single-use replay guard | 120 |

`name_hash` / `tier_hash` = first 16 hex of `sha256(trim+lowercase(value))`. Hashing keeps the key
length fixed, the charset safe (no Redis-key injection), and the keyspace bounded even if a payload
sends junk names. The same normalization runs on `sync` and `get`, so a name always lands in the same
bucket.

Records auto-expire, so a dead or stale server drops off on its own. Index entries are trimmed by
score on every write and carry their own `EXPIRE`, so memory stays bounded.

**Redis is required.** If `REDIS_URL` is unset the feature is simply off — it returns a sealed
"no" / "empty" and never falls through to Postgres.

---

## Wire format

Both endpoints take two query params:

- `k` — the caller's `script_key` (32 chars). Same key the loader validates at init.
- `d` — the **sealed** request payload (an AK1 wire string; URL-safe, alphanumeric only).

The server reads `d`, decrypts + verifies it, and acts on the inner JSON. Responses are **also sealed**
(the hub decodes them with `aegis_open`) and always return **HTTP 200** — success vs failure is carried
inside the sealed body, so a non-2xx never makes `HttpService:HttpGet` throw before the hub can read it.

### `sync` — report this server's pets

Decoded `d`:

```jsonc
{
  "job_id": "3f761db8-….",          // Roblox JobId (this server instance) — the record key
  "place_id": 133438856880402,       // Roblox PlaceId
  "players": 8,
  "max_players": 8,
  "pets": [
    { "name": "Frog",    "tier": "Common" },
    { "name": "Raccoon", "tier": "Mythic" }
  ]
}
```

Sealed response: `{ "ok": true }` on success, `{ "ok": false }` otherwise.

Behavior: upserts `pf:srv:<job_id>` with a 120s TTL and refreshes the per-place name/tier indexes.
Inputs are clamped (see [Limits](#limits-and-tuning)).

### `get` — list matching servers

Decoded `d`:

```jsonc
{
  "names": ["Raccoon", "Owl"],   // optional — match a server that has ANY of these pet names
  "tiers": ["Mythic"],           // optional — match a server that has ANY of these tiers
  "exclude_job": "3f761db8-….",  // the caller's own JobId (excluded, and used to scope the search)
  "max": 25,                     // cap on results
  "max_age": 90                  // only servers seen within N seconds
}
```

Sealed response:

```jsonc
{
  "servers": [
    {
      "job_id": "abcd-….",
      "place_id": 133438856880402,
      "players": 12,
      "max_players": 16,
      "pets": [ { "name": "Raccoon", "tier": "Mythic" } ],
      "age": 5                    // seconds since that server last synced
    }
  ]
}
```

Match logic: a server matches when it holds at least one pet whose `name ∈ names` **or** whose
`tier ∈ tiers`. If both lists are empty, the result is `{ "servers": [] }`. Results are ordered by
`players` descending and capped at `max`.

**Results are scoped to the caller's game.** `get` carries no `place_id`, so the server reads the
caller's own latest sync (`pf:srv:<exclude_job>`) to learn their `place_id` and only returns servers
in that place. A match never teleports a player into a different game. If the caller hasn't synced
(no record for `exclude_job`), `get` returns empty.

---

## Encryption (E2E)

`controller/v1/pet_finder/_pf_envelope.ts`. The same two-layer scheme as the loader's init handshake:

1. **AK1** (`core/crypto/ak1.ts`) — the proprietary stream cipher, for opacity on the wire.
2. **Signed envelope** (`core/crypto/envelope.ts`) — `{ b, ts, n, sig }`,
   `sig = HMAC-SHA256(env_key, b | ts | n)`, with a ±60s freshness window.

Both keys are derived from the caller's `k` plus a baked **pepper** constant:

```
ak1_key = HMAC-SHA256(pepper, "pf:ak1:" + k)  → first 32 hex chars
env_key = HMAC-SHA256(pepper, "pf:env:" + k)  → full 64 hex chars
d       = ak1_encrypt( seal_v9(body, env_key), ak1_key )
```

> **The pepper must be byte-identical** between the server (`__PF_PEPPER` in `_pf_envelope.ts`) and the
> client (`pepper` in `client_aegis.luau`). Current value: `lua-aegis::pet_finder::e2e::v1`. If they
> drift, nothing decrypts.

### What this protects against — and what it doesn't

The hub is the user's own script (not the obfuscated loader), and `k` rides in the URL in the clear,
so the key material can only come from `k` + the pepper (which also ships in the hub). Be honest about
the boundary:

- **Protects against**: passive scrapers, log/CDN leakage, naive replay (single-use nonce + timestamp),
  forging a request without a valid `k`, and the payload being readable in the URL.
- **Does not stop**: an active MITM who can read `k` — they can recompute the keys. That is the same
  blast radius as any valid key holder, which a self-report system can't avoid.

The real gate is the server: a valid `k` + single-use nonce + rate limits + a global validation budget
+ strict input clamps.

---

## Identity, anti-replay, and rate limits

- **Key check** (`core/auth/key_validity.ts`): `pf_key_is_valid(k)` confirms `k` is a real, non-banned,
  non-expired key in any project (reuses `user_by_key_global` + `unused_get_by_value`, read-only). The
  verdict is cached in Redis — 5 min for valid, 60s for invalid — so thousands of requests collapse to
  about one database read per key per window. A key revoked mid-window keeps working on pet_finder for
  up to the positive-cache TTL; that is the accepted trade for low egress.
- **Validation budget** (`pf:keyck:budget`): a global cache-miss circuit breaker (`6000` / 60s). An
  attacker rotating `k` produces a fresh cache miss every request (defeating the per-key cache and
  per-key rate limit), so without this each junk key would cost a database read. Once the window budget
  is spent, new uncached keys are rejected without a database hit. Already-cached valid keys are never
  charged, so normal traffic isn't affected.
- **Nonce** (`core/security/nonce_store.ts`): each `d` carries a single-use nonce, consumed under the
  `pf_sync` / `pf_get` scope. A replayed `d` is rejected; the two scopes can't cross-replay.
- **Rate limits** (`pf_rate_ok`, Redis `INCR`+`EX`, in-memory fallback): `sync` is 60 / 20s per key and
  60 / 20s per job; `get` is 60 / 20s per key.

---

## Client integration

`controller/v1/pet_finder/client_aegis.luau` is a self-contained drop-in. Its AK1 + SHA-256/HMAC
primitives are lifted byte-for-byte from `loader.template.lua` (already proven compatible with the
server's `ak1.ts` / `envelope.ts`), so the seal round-trips.

To wire it into the hub:

```lua
local pets_aegis = require(path_to_client_aegis)   -- or paste the block inline

pets_aegis.key = your_script_key                   -- the same value you send as ?k=

pets_funcs.__function.aegis_seal = pets_aegis.aegis_seal
pets_funcs.__function.aegis_open = pets_aegis.aegis_open
```

Nothing else in the hub changes — the wire stays one `d` param:

```lua
local d   = pets_funcs.__function.aegis_seal({ job_id = job_id, place_id = place_id, players = p, max_players = m, pets = pets })
local url = server_url .. "/v1/pet_finder/sync?k=" .. script_key .. "&d=" .. game:GetService("HttpService"):UrlEncode(d)
local res = request({ Url = url, Method = "GET" })
local body = pets_funcs.__function.aegis_open(res.Body)   -- { ok = true }
```

On a `get` match the hub teleports with
`TeleportService:TeleportToPlaceInstance(place_id, job_id, player)`.

> This is **not** a `loader.template.lua` edit, so `npm run build-loader` is not needed.

---

## Limits and tuning

| Limit | Value | Where |
|---|---|---|
| `k` length | 32 | both controllers |
| `d` size | ≤ 8 KB | both controllers (stays under nginx's request-line buffer) |
| Pets per sync | ≤ 50 | `v1.pet_finder_sync.controller.ts` |
| Pet name / tier length | ≤ 64 / ≤ 32 | sync controller (must match `get`) |
| `players` / `max_players` | clamped to `[0, 200]` | sync controller |
| `get` match terms | ≤ 25 names + 25 tiers | `v1.pet_finder_get.controller.ts` |
| `max` (results) | clamp `[1, 25]`, default 25 | get controller |
| `max_age` | clamp `[1, 120]`, default 90 | get controller |
| Record TTL | 120s | `pet_finder_store.ts` |
| Index TTL | 180s | `pet_finder_store.ts` |
| Query candidate cap | 200 before sort/slice | `pet_finder_store.ts` |
| Key-validity cache | 300s valid / 60s invalid | `key_validity.ts` |
| Validation budget | 6000 / 60s | `key_validity.ts` |

---

## Egress

This is the whole point of the design — keep thousands of sync/get requests off Postgres.

- Pet data: 100% Redis, zero Postgres.
- Nonce + rate limits: Redis.
- Key validity: Redis-cached → roughly one Postgres read per key per 5-minute window, hard-capped by
  the validation budget. Read-only, no writes.
- Redis unavailable: the feature turns off rather than falling through to Postgres.

---

## Files

```
app/api/v1/pet_finder/{sync,get}/route.ts        one-line GET pass-throughs
controller/v1/pet_finder/
  v1.pet_finder_sync.controller.ts               sync handler + input clamps
  v1.pet_finder_get.controller.ts                get handler + scoping
  _pf_envelope.ts                                key derivation, pf_open / pf_seal / pf_response
  v1.pet_finder.models.ts                        shared types
  client_aegis.luau                              hub drop-in (aegis_seal / aegis_open)
  README.md                                      this file
core/cache/pet_finder_store.ts                   Redis store, indexes, rate-limit, query
core/auth/key_validity.ts                        cached key-validity check + validation budget
```

Touched elsewhere: `core/security/nonce_store.ts` (added `pf_sync` / `pf_get` scopes) and
`middleware.ts` (matcher + `__is_api_path` entry so the path is reachable on `api.*` and stamped
`no-store`).

---

## Ops notes

- Requires `REDIS_URL`. No Redis → feature off.
- No database migration — nothing is stored in Postgres.
- Not a loader edit — no `build-loader`, no loader redeploy.
- Reachable on `api.luaegis.net`; the response carries `Cache-Control: no-store` so Cloudflare never
  caches the write-on-GET.
