# 04 — Lua Loader Authentication Pipeline

The full request sequence from the Roblox client executing the loader to the protected script running. Three round-trips, all AK1-encrypted.

## Sequence

```mermaid
sequenceDiagram
  autonumber
  participant Loader as Lua Loader<br/>(Roblox client)
  participant Init as GET /api/v8/init/:uuid.lua
  participant Auth1 as GET /api/v8/auth/init
  participant Auth2 as GET /api/v8/auth/start/:session
  participant Resolver as core/auth/key_resolver
  participant DB as Supabase

  Loader->>Init: ?k=KEY (or no key in FFA mode)
  Init->>DB: scripts.script_by_id(uuid)
  alt FFA mode
    Init-->>Loader: full patched loader (no key check)
  else Whitelisted
    Init->>DB: users.user_by_key OR unused_keys.unused_get
    alt key found + not banned + not expired
      Init-->>Loader: full patched loader source
    else
      Init-->>Loader: 200 OK with body 'return' so loader self-aborts
    end
  end

  Note over Loader: client now runs loader → calls /auth/init
  Loader->>Auth1: t=ak1(json{p,h,d}, key) v=ver k=key
  Auth1->>Resolver: resolve_key(k, script_uuid, hwid_hash)
  alt source = users (already claimed)
    Resolver-->>Auth1: { result, user_id }
  else source = unused_keys
    Resolver->>DB: users.user_claim_key(...)<br/>unused_keys.unused_delete(...)
    Resolver-->>Auth1: { result, user_id } (post-claim)
  else not found
    Auth1-->>Loader: 403 Key Invalid
  end

  Auth1->>DB: session_create(session_id, key, hwid, project, expires=now+30s)
  Auth1-->>Loader: ak1-encrypted whitelist_init_response<br/>{session_token, hwid, server_time, ...}

  Note over Loader: client decrypts, derives session_id, computes binding sig
  Loader->>Auth2: t=ak1(json{n,ts,s}, key)<br/>i=ak1(json{sd,va,vb,executor,...}, key)
  Auth2->>DB: session_store.session_get(session_id)
  Auth2->>Auth2: verify session-binding signature (sig(session_id, key))
  Auth2->>Auth2: HWID match (session.hwid === client_hwid)
  Auth2->>Auth2: verify bsdata (sd, va, vb) — re-derive expected
  Auth2->>DB: session_start(session_id, ttl=__auth_active_session_ttl_s)
  Auth2-->>DB: activity_log_event(kind='exec', ...) [async]
  Auth2-->>DB: user_increment_total_executions(user_id) [async]
  Auth2-->>Loader: ak1(json{k: cdn_key}, key)

  Note over Loader: loader now has cdn_key — fetches & runs the protected script
```

## Step-by-step

### 1. Loader bootstrap — `GET /api/v8/init/:uuid.lua?k=KEY`
- **Handler**: `controller/v8/v8.init_serve.controller.ts → handle_init_serve`
- Validates UUID, fetches the `scripts` row.
- If `ffa_mode = true`: skip key check, build & return loader.
- Else: lookup key first in `users` (claimed), then `unused_keys` (still unclaimed). Reject if banned or expired.
- Calls `core/loader/patch_loader.ts → build_loader(...)` to inject the script's UUID, base URL, heartbeat interval into the Lua loader template.
- Always returns **200 OK** (returns `"return;\n"` on rejection so executors that drop non-200 responses don't silently break).

### 2. Auth init — `GET /api/v8/auth/init`
- **Handler**: `controller/v8/v8.auth_init.controller.ts → handle_auth_init`
- Decrypts `t=` payload to extract `{ p: place_id, h: hwid, d: executor }`.
- Hashes HWID with `SESSION_SECRET`.
- Calls **`resolve_key(k, script_uuid, hwid_hash)`** — the unified dispatcher:
  1. Try `users.user_by_key(project_id, k)` → returning user
  2. Try `unused_keys.unused_get(k, project_id)` → first claim:
     - if expired: return synthesized result with status='expired' (rejected below)
     - else: `user_claim_key(...)` (insert into users with HWID bound) + `unused_delete(k)`
- Status / ban / expiry gate.
- Creates a 30-second pre-auth session in `sessions`.
- Returns AK1-encrypted `whitelist_init_response` containing the encoded session token.

### 3. Auth start — `GET /api/v8/auth/start/:session`
- **Handler**: `controller/v8/v8.auth_start.controller.ts → handle_auth_start`
- Decrypts `t=` payload `{n: nonce, ts: unix, s: session_binding_proof}`.
- Verifies the binding signature: `s` must equal `nibble_xor(session_id, key)`.
- Re-validates HWID against the session-stored value.
- Decrypts `i=` (the verifier) and re-derives `sd, va, vb` from the bootstrap secret to confirm authenticity.
- On success: `session_start` (extends TTL by `__auth_active_session_ttl_s`), logs the exec via `activity_log_event` and bumps `users.total_executions` via the atomic RPC.
- Derives the `cdn_key` deterministically from `(sd, va, vb, bootstrap_secret)` and returns it AK1-encrypted.

### 4. Script delivery (out of scope here)
- Loader uses `cdn_key` to decrypt the actual script payload from CDN.
- Heartbeat keeps the session alive — see [05-heartbeat-session.md](05-heartbeat-session.md).

## Failure modes that return ok-shaped 403/401

| Condition | HTTP | Response shape |
|---|---|---|
| Key not found (any source) | 403 | `! Key Invalid…` |
| Status banned | 403 | `! Key Blacklisted, Reason: X. Blacklisted for Y days.` |
| Time-based expiry (key_expire passed) | 403 | `! Key Expired…` |
| HWID mismatch | 403 | `! HWID Mismatch…` |
| Session not found / expired (auth_start) | 401 | json error |
| Replay (nonce reused) | 400 | json error |
| Stale timestamp (±60 s) | 400 | json error |
| Verifier mismatch | 403 | json error |
| Rate limit | 429 | json error |

All 403s on `init` always have `Content-Type: text/plain` (matches what executor surface expects).
