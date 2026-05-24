---
name: lua-aegis-api
description: |
  Reference for the lua-aegis dashboard's REST API at /api/v3. Use this skill when
  writing code that calls the API from the user bot (lua-aegis-user-bot), admin bot,
  Lua loader, frontend, or any external script — and when designing new endpoints
  that should match the conventions documented here. Covers auth (Bearer api_key
  for bot/external + cookie session for the dashboard), identifier resolution
  (discord_id vs script_key vs user_id), error envelope, sync wait semantics on
  /users/{id}/shutdown and /users/{id}/message, rate limits, and per-endpoint
  request/response shapes.
allowed-tools:
  - Read
  - Bash
---

# Lua Aegis API — `/api/v3`

Single source of truth for every `/api/v3` endpoint. Surface this skill before guessing endpoint shapes from existing call sites — the user-bot's `lua_aegis.api.ts` mixes legacy verb-named paths with the v3 REST redesign and isn't a clean reference.

---

## Conventions

- **Base URL**: `process.env.AEGIS_BASE_URL` (default `http://localhost:3000`).
- **Auth modes**:
  - `Authorization: Bearer <api_key>` — bot / external. The api_key is account-scoped.
  - Session cookie `__atmc__sess__` — dashboard frontend (signed JWT, sub = account uuid).
  - The redesigned `users` family + `analytics` / `audit` / `webhooks` accept EITHER (dual-auth via `accept_either_auth`). Legacy verb-named routes are Bearer-only. Auth pages and developer-credential routes are cookie-only.
- **Response envelope**: every reply is wrapped:

```jsonc
{ "success": true,  "data": { ... } }
{ "success": false, "error": "...", "code": "...", "requestid": "uuid" }
```

The user-bot's `aegis.api.ts` unwraps `data` automatically — its functions return the inner payload.

- **Identifier resolution**: `{user_id|discord_id|script_key}` paths and queries auto-detect the kind:
  - UUID `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx` → `user_by_id`
  - 17-20 numeric digits → `user_by_discord(project_id, …)`
  - 32 alphanumeric (no hyphens) → `user_by_key(project_id, …)`
  - Miss falls through to the next shape; null if all miss → 404.
- **Cross-tenant safety**: 404 never 403, to avoid project enumeration.
- **Rate limits**: every Bearer-auth route runs through a per-IP bucket via `__rl_api_public`. Soft caps; back off on 429.

---

## API Docs:

### 1. User Whitelist / Updating / Delete / Get Sessions, Etc

#### 1.1. Whitelist a user

```
POST: /api/v3/projects/{uuid}/users/
Authorization: API Key / Cookie session

Data:
discord_id  - REQUIRED
note        - OPTIONAL
expire_time - OPTIONAL ( unix seconds | "+30d" / "+12h" / "+90m" | ISO datetime | "permanent" )

Result:
( JSON )
success       : true/false
message       : "Whitelisted"
generated_key : "AEGIS_a1b2c3..."  (32 chars)
key_expire    : unix seconds | null
discord_id    : "867592202708582401"

Errors:
409 ALREADY_HAS_KEY — discord already whitelisted on this project
422 VALIDATION      — bad discord_id / expire_time
```

#### 1.2. Whitelist (bulk)

```
POST: /api/v3/projects/{uuid}/users/
Authorization: API Key / Cookie session 

Data:
discord_ids[] - REQUIRED  
note          - OPTIONAL
expire_time   - OPTIONAL

Result:
( JSON )
success   : true
message   : "Bulk whitelist complete"
generated : [{ discord_id, generated_key, key_expire }]
skipped   : [{ discord_id, reason }]   ("already_whitelisted", etc)

Note: Only accept from official LuaAegis BOT/Dashboard integrations, to prevent abuse. No open bulk-whitelist endpoint.
```

#### 1.3. Updating user

```
PATCH: /api/v3/projects/{uuid}/users/
Authorization: API Key / Cookie session

Data:
script_key  - REQUIRED  (32 chars, the user's key)
note        - OPTIONAL
expire_time - OPTIONAL

Result:
( JSON )
success   : true/false
message   : "User updated"
user_data : { full users row }

Note: v1 supports CLAIMED users only (rows in `users` table).
      Unclaimed `unused_keys` mutations TBD.
```

#### 1.4. Deleting a key

```
DELETE: /api/v3/projects/{uuid}/users/
Authorization: API Key / Cookie session

Data:
script_key - REQUIRED

Result:
( JSON )
success : true/false
message : "Deleted user and revoked key"  (claimed)
                  | "Deleted unclaimed key"  (unused_keys row)
```

#### 1.5. Get all users (list)

```
GET: /api/v3/projects/{uuid}/users
Authorization: API Key / Cookie session

Result:
( JSON )
users       : [{ full users row }]

Note: No pagination yet — returns all users. ( API Request, NOT a FRONTEND Request. )


```

#### 1.6. Get user data (by identifier)

```
GET: /api/v3/projects/{uuid}/users/{discord_id | script_key | user_id}
Authorization: API Key / Cookie session

Result:
( JSON )
success    : true
identifier : { kind: "discord_id"|"script_key"|"user_id", raw: "..." }
user_data  : { full users row — id, user_key, status, total_executions, key_expire, fingerprint, ... }
sessions   : [{ session_id, place_id, expires_at, executions, started }]
```

#### 1.7. Get user sessions (alias)

```
GET: /api/v3/projects/{uuid}/users/get_sessions?discord_id=...
Authorization: API Key / Cookie session

Query:
discord_id (or `identifier=`) - REQUIRED  (any of discord_id | script_key | user_id)

Result:
( JSON )
user_id  : "u_..."
sessions : [{
    session_id  : "...",
    session_data: { place_id, expires_at, executions, started, script_id?, metadata?, created_at }
}]
```

#### 1.8. Shutdown user (sync)

```
POST: /api/v3/projects/{uuid}/users/{discord_id | script_key | user_id}/shutdown?message=...
Authorization: API Key / Cookie session

Query:
message - OPTIONAL  (pre-shutdown toast text, max 256 chars)

Result:
( JSON )
success      : true/false  (false if pending > 0 after timeout)
message      : "All sessions terminated" | "N terminated, M still pending after timeout"
terminated   : count
pending      : count  (loader hasn't ack'd yet — will still die on next heartbeat)
elapsed_time : milliseconds (server-side wait time)

! WAIT TILL SHUTDOWN SUCCESS / FAILED  (server polls up to 25s before responding)
```

#### 1.9. Message user (sync)

```
POST: /api/v3/projects/{uuid}/users/{discord_id | script_key | user_id}/message?title=...&message=...
Authorization: API Key / Cookie session

Query:
title   - OPTIONAL  (concatenated as `${title}\n${message}` if present)
message - REQUIRED  (max 256 chars total)

Result:
( JSON )
success      : true/false
message      : "All toasts delivered" | "N delivered, M still pending after timeout"
delivered    : count
pending      : count
elapsed_time : milliseconds

! WAIT TILL MESSAGE DELIVERED / FAILED
```

#### 1.10. Unwhitelist by discord

```
MOVED to: 1.4. Deleting a key 
```

#### 1.11. Reset HWID

```
POST: /api/v3/projects/{uuid}/users/{discord_id | script_key | user_id}/reset-hwid
Authorization: API Key / Cookie session

Result:
( JSON )
reset       : true/false
no_hwid_yet : true/false  (true when user redeemed but never executed — nothing to reset)
user_id     : "u_..."
```

#### 1.12. Stats

```
GET: /api/v3/projects/{uuid}/users/{discord_id | script_key | user_id}/stats
Authorization: API Key / Cookie session

Result:
( JSON )
stats: {
  user_id           : "u_..."
  status            : "active" | "no_hwid" | "reset" | "banned"
  active_sessions   : number
  total_executions  : number
  total_resets      : number
  last_seen_at      : unix | null
  last_executor     : "..." | null
  last_place_id     : "..." | null
  key_expire        : unix | null
  fingerprint_set   : true/false
  key               : "..."
  last_reset_at     : unix | null
  banned            : true/false
  ban_reason        : "..." | null
  user_note         : "..." | null
}

Note: returns the CURATED bot-friendly shape (derived `fingerprint_set: bool`,
      `banned: bool` flags, plus `active_sessions` count). The new GET /users/{id}
      (1.6) returns the RAW user row + inline sessions; panel buttons stay on this
      endpoint because they need the curated shape.
```

#### 1.13. Sessions

```
GET: /api/v3/projects/{uuid}/users/{discord_id | script_key | user_id}/sessions
Authorization: API Key / Cookie session

Result:
( JSON )
user_id  : "u_..."
sessions : [{
    session_id : "...",
    place_id   : "..." | null,
    expires_at : unix,
    executions : number,
    started    : true/false,
    script_id  : "..." | null,
    metadata   : { executor?, uid?, region?, device?, job_id?, ... } | null,
    created_at : unix
}]

Note: flat shape (each session is a top-level object with no `session_data` nesting).
      For the nested-shape alias used by some clients see 1.7.
```

#### 1.14. Redeem (panel button)

```
POST: /api/v3/projects/{uuid}/users/redeem
Authorization: API Key

Data:
discord_id       - REQUIRED
key              - REQUIRED  (32 chars)
discord_username - OPTIONAL
discord_avatar   - OPTIONAL

Result:
( JSON )
redeemed   : true/false
stage      : "bound" | "already_bound" | ...
user_id    : "u_..."
key        : "AEGIS_..."
key_note   : "..." | null
key_expire : unix | null
```

---

### 2. Project API

#### 2.1. Get all detail (account snapshot)

```
GET: /api/v3/accounts/{account_uuid}/details
Authorization: Cookie session  (dashboard only — DO NOT put api_key in URL)

Result:
{
    "success": true,
    "account": {
        "uuid"            : "b750dee2-fb5c-40fd-8cf8-6b63a64fb3b2",
        "email"           : "starrykitsch99@gmail.com",
        "reg_discord_id"  : "388956318347821057",
        "plan"            : "enterprise",
        "reg_date_unix"   : 1777474473,
        "expiry_date_unix": 1780117549,
        "server_region"   : "us-east",
        "account_id"      : "..."
    },
    "__projects": [
        {
            "uuid"          : "da36724e-029f-4b39-9391-6e94063d00e2",
            "name"          : "Atomic Hubs",
            "desc"          : "",
            "created_at_unx": 1777531387,
            "settings": {
                "instance_limit"        : 10,
                "rbx_account_limit"     : 3,
                "hwid_reset_cd"         : 24,
                "allow_hwid_reset"      : true,
                "allow_hwid_cloned_keys": false,
                "hwidless"              : false
                ! WEBHOOK URLs are intentionally OMITTED here.
                ! Fetch via GET /api/v3/projects/{uuid}/webhooks (2.9).
            },
            "scripts": [
                {
                    "uuid"                : "f95e3f28-...",
                    "name"                : "Atomic",
                    "version"             : "0000",
                    "free_for_all"        : true,
                    "dev_consoles"        : true,
                    "heartbeat"           : true,
                    "fast_mode"           : false,
                    "script_enabled"      : false,
                    "last_edit_un"        : 1777935685,
                    "created_at_unx"      : 1777650743,
                    "auto_security_update": true
                }
            ]
        }
    ],
    "__analytics": { ... exec/script/daily charts + summary ... }
}
```

#### 2.2. List projects

```
GET: /api/v3/projects
Authorization: Cookie session

Result:
( JSON )
projects: [{ project_with_scripts row — uuid, name, description, settings, scripts[] }]
```

#### 2.3. Create project

```
POST: /api/v3/projects
Authorization: Cookie session

Data:
name        - REQUIRED
description - OPTIONAL

Result:
( JSON )
success : true
project : { project_with_scripts — newly created with default settings }
```

#### 2.4. Get single project

```
GET: /api/v3/projects/{uuid}
Authorization: Cookie session

Result:
( JSON )
project: {
  uuid, name, desc, created_at_unx,
  settings: { ... INCLUDES webhook URLs (only the /accounts/details aggregate strips them) ... },
  scripts: [...]
}
```

#### 2.5. Update project

```
PATCH: /api/v3/projects/{uuid}
Authorization: Cookie session

Data:
name                   - OPTIONAL
description            - OPTIONAL  (null to clear)
instance_limit         - OPTIONAL
rbx_account_limit      - OPTIONAL
hwid_reset_cd_h        - OPTIONAL
allow_hwid_reset       - OPTIONAL
allow_hwid_cloned_keys - OPTIONAL
hwidless               - OPTIONAL
exec_logs_wh           - OPTIONAL  (webhook URLs — empty string clears)
alert_logs_wh          - OPTIONAL
deploy_logs_wh         - OPTIONAL

Result:
( JSON )
success : true
project : { updated }
```

#### 2.6. Delete project

```
DELETE: /api/v3/projects/{uuid}
Authorization: Cookie session

Result:
( JSON )
success         : true
deleted_users   : count
deleted_scripts : count
```

#### 2.7. Project analytics

```
GET: /api/v3/projects/{uuid}/analytics?period=24h|7d|30d
Authorization: API Key OR Cookie session

Query:
period - OPTIONAL  (default 7d; one of 24h | 7d | 30d)

Result:
( JSON )
success      : true
period       : "7d"
project_id   : "..."
summary      : { total_exec, active_today }
exec_chart   : [...]
script_chart : [...]
daily_chart  : [...]
top_games    : [...]
platform_pie : [...]
executor_pie : [...]
top_region   : [...]

Note: v1 returns owner-wide data (not yet per-project filtered).
```

#### 2.8. Project audit log

```
GET: /api/v3/projects/{uuid}/audit?limit=&before=
Authorization: API Key OR Cookie session

Query:
limit  - OPTIONAL  (default 50, max 500)
before - OPTIONAL  (ISO timestamp; cursor for pagination)

Result:
( JSON )
success     : true
project_id  : "..."
events      : [{ id, kind: "exec", project_id, script_id, user_id, hwid_hash, ip_hash, place_id, executor, region, device, metadata, created_at }]
next_before : ISO timestamp | null

Note: v1 surfaces exec events from the `activity` table only.
      Non-exec audit log (whitelist / unwhitelist / shutdown / etc) is TODO.
```

#### 2.9. Project webhooks (read)

```
GET: /api/v3/projects/{uuid}/webhooks
Authorization: API Key OR Cookie session

Result:
( JSON )
project_id     : "..."
exec_logs_wh   : "https://..." | null
alert_logs_wh  : "https://..." | null
deploy_logs_wh : "https://..." | null
```

#### 2.10. Project webhooks (update)

```
PATCH: /api/v3/projects/{uuid}/webhooks
Authorization: API Key OR Cookie session

Data:
exec_logs_wh   - OPTIONAL  (URL or "" to clear; omit to leave unchanged)
alert_logs_wh  - OPTIONAL
deploy_logs_wh - OPTIONAL

Result:
( JSON )
success        : true
project_id     : "..."
exec_logs_wh   : "..." | null
alert_logs_wh  : "..." | null
deploy_logs_wh : "..." | null
```

#### 2.11. Multi-project users (admin aggregator)

```
GET: /api/v3/projects/users[?project={uuid}&from=START-END]
Authorization: Cookie session

Query:
project - OPTIONAL  (filter to one project)
from    - OPTIONAL  ("1-50" — 1-indexed inclusive; pagination)

Result:
( JSON )
proj: [{
    uuid, proj_name, proj_desc, total,
    prod_usrs: [{ user row + claimed/unclaimed status }]
}]

Note: this is the dashboard's "Users" tab data source.
      Does NOT respect /users (per-project) shape — different aggregator.
```

#### 2.12. Account invite history

```
GET: /api/v3/accounts/{uuid}/invite-history
Authorization: Cookie session

Result:
( JSON )
codes : [{ code, redeemed_by, redeemed_at, status }]
```

#### 2.13. Account redeem code

```
POST: /api/v3/accounts/{uuid}/redeem
Authorization: Cookie session

Data:
code - REQUIRED  (invite / promo code)

Result:
( JSON )
success : true
applied : { plan_upgrade?, balance_credit?, ... }
```

---

### 3. Per-Session Operations (legacy granular ops)

#### 3.1. Shutdown one session

```
POST: /api/v3/projects/{uuid}/sessions/{session_id}/shutdown
Authorization: API Key

Result:
( JSON )
shutdown : true/false  (false = session row already gone / expired)

Note: kept for per-session granularity. For "kill all sessions for this user",
      prefer 1.8 which is sync + returns elapsed_time.
```

#### 3.2. Message one session

```
POST: /api/v3/projects/{uuid}/sessions/{session_id}/message
Authorization: API Key

Data:
payload - REQUIRED  (toast text, max 256 chars)

Result:
( JSON )
queued : true/false  (false = session no longer active)
```

---

### 4. Scripts

#### 4.1. List scripts in a project

```
GET: /api/v3/projects/{uuid}/scripts
Authorization: Cookie session

Result:
( JSON )
scripts: [{ script_row — uuid, name, version, ffa_mode, status, ... }]
```

#### 4.2. Create script

```
POST: /api/v3/projects/{uuid}/scripts
Authorization: Cookie session

Data:
name    - REQUIRED
version - OPTIONAL  (default "0000")

Result:
( JSON )
success : true
script  : { script_row }
```

#### 4.3. Get single script

```
GET: /api/v3/projects/{uuid}/scripts/{script_uuid}
Authorization: Cookie session

Result:
( JSON )
script : { full script_row + counters }
```

#### 4.4. Update script

```
PATCH: /api/v3/projects/{uuid}/scripts/{script_uuid}
Authorization: Cookie session

Data:
name             - OPTIONAL
version          - OPTIONAL
ffa_mode         - OPTIONAL
dev_consoles     - OPTIONAL
heartbeat        - OPTIONAL
fast_mode        - OPTIONAL
auto_sec_update  - OPTIONAL
status           - OPTIONAL  ("active" | "inactive" | "draft")

Result:
( JSON )
success : true
script  : { updated }
```

#### 4.5. Delete script

```
DELETE: /api/v3/projects/{uuid}/scripts/{script_uuid}
Authorization: Cookie session

Result:
( JSON )
success : true
```

#### 4.6. Restart script (kill running sessions)

```
POST: /api/v3/projects/{uuid}/scripts/{script_uuid}/restart
Authorization: Cookie session

Result:
( JSON )
success         : true
sessions_killed : count
elapsed_time    : ms
```

#### 4.7. Script loader (Lua source)

```
GET: /api/v3/projects/{uuid}/scripts/{script_uuid}/loader
Authorization: PUBLIC  (Lua loaders fetch this; do not gate)

Result:
text/plain  Lua source code
```

#### 4.8. Script stats

```
GET: /api/v3/projects/{uuid}/scripts/{script_uuid}/stats
Authorization: Cookie session

Result:
( JSON )
total_executions : count
last_24h_count   : count
unique_users     : count
top_games        : [...]
```

---

### 5. Auth & Session Lifecycle

#### 5.1. Sign up

```
POST: /api/v3/auth/sign-up
Authorization: NONE  (Discord OAuth flow may add tokens via cookies)

Data:
discord_id       - REQUIRED
discord_username - REQUIRED
email            - OPTIONAL

Result:
( JSON ) + Set-Cookie: __atmc__sess__=<jwt>
account: { uuid, email, plan, server_region, ... }
```

#### 5.2. Sign in

```
POST: /api/v3/auth/sign-in
Authorization: NONE

Data:
api_key - REQUIRED

Result:
( JSON ) + Set-Cookie: __atmc__sess__=<jwt>
account: { uuid, plan, server_region, ... }
```

#### 5.3. Sign out

```
POST: /api/v3/auth/sign-out
Authorization: Cookie session

Result:
( JSON )
success: true
+ Set-Cookie clearing __atmc__sess__
```

#### 5.4. Me (current session)

```
GET: /api/v3/auth/me?withdetails=true
Authorization: Cookie session

Query:
withdetails - OPTIONAL  ("true" to include full account record)

Result:
( JSON )
sub  : "<account uuid>"
exp  : unix
account?: { full account record from registry }   (only when withdetails=true)
```

#### 5.5. Sign-in by Discord (OAuth callback)

```
GET: /api/v3/auth/by-discord?code=...
Authorization: NONE  (Discord OAuth code in query)

Result:
Redirect to dashboard with session cookie set, OR redirect to /login on failure.
```

---

### 6. Developer Credentials

#### 6.1. Get my API key

```
GET: /api/v3/developers/apikey
Authorization: Cookie session

Result:
( JSON )
api_key : "<32-char hex>"

Note: lazy-creates if accounts.api_key is null.
```

#### 6.2. Rotate API key

```
POST: /api/v3/developers/apikey
Authorization: Cookie session

Result:
( JSON )
api_key : "<new 32-char hex>"

Note: invalidates the previous key. All bot integrations must re-key.
```

#### 6.3. Clear API key cookie

```
DELETE: /api/v3/developers/apikey
Authorization: Cookie session

Result:
( JSON ) + Set-Cookie clearing the api_key cookie
success: true

Note: clears the COOKIE only — the DB row is untouched.
```

#### 6.4. List API tokens

```
GET: /api/v3/developers/apitoken
Authorization: Cookie session

Result:
( JSON )
tokens: [{ id, name, access, prefix, created_at, last_used_at, revoked }]
```

#### 6.5. Create API token

```
POST: /api/v3/developers/apitoken
Authorization: Cookie session

Data:
name   - REQUIRED
access - REQUIRED  ("read_only" | "read_write" | "full")

Result:
( JSON )
token : "<full bearer string — show ONCE, store sha256 server-side>"
id    : "..."
```

#### 6.6. Update / revoke API token

```
PATCH: /api/v3/developers/apitoken
Authorization: Cookie session

Data:
id       - REQUIRED
name     - OPTIONAL
access   - OPTIONAL
revoked  - OPTIONAL  (true to revoke)

Result:
( JSON )
success : true
token   : { updated metadata }
```

---

### 7. Discord-Bot Key Operations (Bearer)

These are used by the **internal management bot** (`lua-aegis-bot/`) for staff key generation. The user-bot uses §1 (REST users family) instead.

#### 7.1. Generate key

```
POST: /api/v3/keys/generate
Authorization: API Key

Data:
project_uuid - REQUIRED
script_id    - REQUIRED
discord_id   - OPTIONAL  (pre-bind a key to a Discord user)
note         - OPTIONAL
expire_days  - OPTIONAL

Result:
( JSON )
key        : "AEGIS_..."
key_expire : unix | null
```

#### 7.2. Revoke key

```
POST: /api/v3/keys/revoke
Authorization: API Key

Data:
key    - REQUIRED  (the script_key to revoke)
reason - OPTIONAL

Result:
( JSON )
revoked : true/false
```

#### 7.3. Validate key

```
POST: /api/v3/keys/validate
Authorization: API Key

Data:
key  - REQUIRED
hwid - OPTIONAL  (validates fingerprint binding)

Result:
( JSON )
valid       : true/false
status      : "active" | "expired" | "banned" | "no_hwid"
key_expire  : unix | null
```

---

### 8. Me (current account)

#### 8.1. My account

```
GET: /api/v3/me/account
Authorization: API Key

Result:
( JSON )
account: {
  id, discord_id, username, plan, server_region,
  reg_date_unix, api_key_expire
}
```

#### 8.2. My projects

```
GET: /api/v3/me/projects
Authorization: API Key

Result:
( JSON )
projects: [{ uuid, name, description, scripts: [{ uuid, name, version }], user_count }]
```

---

### 9. Discord Proxy (cached, no auth)

#### 9.1. Single Discord user

```
GET: /api/v3/discord/user/{discord_id}
Authorization: NONE

Result:
( JSON )
user: {
  id           : "...",
  username     : "...",
  global_name  : "...",
  avatar_url   : "...",
  badges       : ["..."],
  cached       : true/false
}

Cache: 1h LRU (10k cap).
```

#### 9.2. Bulk Discord users

```
POST: /api/v3/discord/user/details
Authorization: NONE

Data:
ids[] - REQUIRED

Result:
( JSON )
users: [{ id, username, global_name, avatar_url, badges }]
```

---

### 10. Roblox Proxy (cached, no auth)

#### 10.1. Roblox user

```
GET: /api/v3/roblox/user/{roblox_id}
Authorization: NONE

Result:
( JSON )
user: {
  id           : "1234567",
  username     : "Blue_Khezu",
  display_name : "Blue Khezu",
  avatar_url   : "https://tr.rbxcdn.com/..."
}
cached : true/false

Cache: 1h LRU (10k cap).
```

#### 10.2. Roblox place thumbnails (batch)

```
GET: /api/v3/roblox/thumbnails?pids=123,456,789
Authorization: NONE

Query:
pids - REQUIRED  (comma-separated place_ids)

Result:
( JSON ) — map of place_id → image URL
{ "123": "https://...", "456": "https://...", "789": "..." }
```

---

### 11. Top-Level Analytics & Rewards

#### 11.1. Account analytics overview

```
GET: /api/v3/analytics/overview
Authorization: Cookie session

Result:
( JSON )
stats           : { t_exc, t_user, t_execution_today, t_cracker_banned, ... }
execution_chart : [...]
script_chart    : [...]
daily_chart     : [...]
platform_pie    : [...]
executor_pie    : [...]
top_region      : [...]
top_games       : [...]
hourly_*        : [...]

Note: same shape as `accounts/{uuid}/details.analytics` but as a standalone endpoint.
```

#### 11.2. Rewards page

```
GET: /api/v3/rewards/{uuid}
Authorization: NONE  (public)

Result:
( JSON )
rewards     : [...]
analytics   : { ... }
checkpoints : [...]
```

---

### 12. Admin Per-User (cookie auth)

The dashboard's user-detail page uses these. The bot uses §1 (REST) where possible.

#### 12.1. Admin update user

```
PATCH: /api/v3/projects/{uuid}/users/{user_id}
Authorization: Cookie session

Data:
note        - OPTIONAL
expire_time - OPTIONAL
status      - OPTIONAL  ("active" | "banned")
ban_reason  - OPTIONAL

Result:
( JSON )
success   : true
user_data : { updated }
```

#### 12.2. Admin delete user

```
DELETE: /api/v3/projects/{uuid}/users/{user_id}
Authorization: Cookie session

Result:
( JSON )
success : true
```

#### 12.3. Admin reset HWID

```
POST: /api/v3/projects/{uuid}/users/{user_id}/reset-hwid
Authorization: Cookie session

Result:
( JSON )
reset : true/false
```

#### 12.4. Admin: list user's sessions

```
GET: /api/v3/projects/{uuid}/users/{user_id}/sessions
Authorization: Cookie session

Result:
( JSON )
sessions: [{ session_id, place_id, expires_at, executions, started, metadata }]
```

#### 12.5. Admin: shutdown one session

```
POST: /api/v3/projects/{uuid}/users/{user_id}/sessions/{session_id}/shutdown
Authorization: Cookie session

Result:
( JSON )
shutdown : true/false
```

#### 12.6. Admin: message one session

```
POST: /api/v3/projects/{uuid}/users/{user_id}/sessions/{session_id}/message
Authorization: Cookie session

Data:
title   - OPTIONAL
message - REQUIRED

Result:
( JSON )
queued       : true/false
elapsed_time : ms
```

#### 12.7. Admin: per-session generic actions

```
POST: /api/v3/projects/{uuid}/users/{user_id}/sessions/{session_id}/actions
Authorization: Cookie session

Data:
action - REQUIRED  (e.g. "kick_with_message", "set_metadata", ...)
...    - action-specific payload

Result:
( JSON ) — action-specific
```

#### 12.8. Admin: shutdown ALL of user's sessions (sync)

```
POST: /api/v3/projects/{uuid}/users/{user_id}/shutdown
Authorization: Cookie session  (also accepts Bearer per dual-auth)

See 1.8 for behavior — same controller.
```

#### 12.9. Admin: message ALL of user's sessions (sync)

```
POST: /api/v3/projects/{uuid}/users/{user_id}/message
Authorization: Cookie session

See 1.9 for behavior.
```

---

### 13. Admin Batch Ops (cookie auth)

#### 13.1. Mass-generate keys (unclaimed)

```
POST: /api/v3/projects/{uuid}/users/keys/mass_generate
Authorization: Cookie session

Data:
count       - REQUIRED  (max 1000)
expire_days - OPTIONAL
note        - OPTIONAL

Result:
( JSON )
keys: ["AEGIS_...", ...]
```

#### 13.2. Export keys

```
GET: /api/v3/projects/{uuid}/users/keys/export?format=txt|json
Authorization: Cookie session

Query:
format - OPTIONAL  (default "txt"; json returns structured data)

Result:
text/plain  newline-delimited keys
   OR
( JSON )    { unused: [...], claimed: [...] }
```

#### 13.3. Import users (bulk file upload)

```
POST: /api/v3/projects/{uuid}/users/import
Authorization: Cookie session
Content-Type: multipart/form-data

Data:
file - REQUIRED  (.txt with one discord_id per line, OR .json array)

Result:
( JSON )
imported : count
skipped  : count
errors   : [{ line, reason }]
```

#### 13.4. Compensate (extend expiry on all non-permanent keys)

```
POST: /api/v3/projects/{uuid}/users/compensate
Authorization: Cookie session

Data:
days - REQUIRED  (extend each non-null key_expire by this many days)

Result:
( JSON )
extended : count
```

---

## Sync wait semantics — `/users/{id}/shutdown` and `/users/{id}/message`

Both endpoints poll the relevant table until every target acknowledges or 25 s elapses (kept under typical 30 s CDN/proxy timeout).

- **Shutdown** — after force-expiring each session, polls `sessions` rows. A session counts as terminated when row is gone (TTL filter excludes expired) OR `started` flips to false. Optional `?message=` enqueues a toast before shutdown.
- **Message** — after enqueueing each toast, polls `script_outbound_messages.delivered` per row until all delivered or timeout.

Both return `success: false` (with `pending > 0`) on partial completion; HTTP status is still 200. Branch on `pending` not status code.

---

## Errors

| Status | Code                       | When                                                  | Recovery                       |
|--------|----------------------------|-------------------------------------------------------|--------------------------------|
| 400    | BAD_REQUEST                | malformed JSON / missing body                         | fix the request                |
| 401    | UNAUTHORIZED               | missing or invalid Bearer / cookie                    | re-auth                        |
| 403    | FORBIDDEN                  | account mismatch on cookie routes                     | check session sub              |
| 404    | NOT_FOUND                  | project not owned, user not in project                | check inputs                   |
| 409    | CONFLICT / ALREADY_HAS_KEY | duplicate whitelist                                   | use PATCH to update            |
| 422    | VALIDATION                 | zod schema reject (bad discord_id, expire_time, etc.) | fix the field per the message  |
| 429    | RATE_LIMIT                 | per-IP bucket exceeded                                | back off (Retry-After-ish hdrs)|
| 500    | INTERNAL / SERVER_ERROR    | DB / unexpected                                       | retry once; surface to user    |

---

## Code example (Node / axios)

```ts
import axios from 'axios'
const http = axios.create({
  baseURL: process.env.AEGIS_BASE_URL,
  timeout: 12_000,
  headers: { 'Content-Type': 'application/json' },
})

// 1.1 — single whitelist
const r = await http.post(
  `/api/v3/projects/${project_uuid}/users`,
  { discord_id: '867592202708582401', note: 'VIP', expire_time: '+30d' },
  { headers: { Authorization: `Bearer ${api_key}` } },
)
const { generated_key } = r.data.data

// 1.8 — sync shutdown all sessions for a discord_id
const r2 = await http.post(
  `/api/v3/projects/${project_uuid}/users/${discord_id}/shutdown?message=banned`,
  {},
  { headers: { Authorization: `Bearer ${api_key}` }, timeout: 30_000 },
)
console.log(r2.data.data) // { terminated, pending, elapsed_time, ... }
```

---

## References

- [identifier_rules.md](references/identifier_rules.md) — exact regex + collision handling for `{discord_id|script_key|user_id}` resolution.

---

## When designing new endpoints

- Follow REST conventions: `POST` create, `PATCH` update, `DELETE` remove, `GET` read.
- Bearer-auth routes go through `api_key_gate` from [core/security/apiKeyAuth.ts](../../../lua-aegis/core/security/apiKeyAuth.ts).
- Routes that should also accept dashboard cookie auth use [accept_either_auth](../../../lua-aegis/core/security/accept_either_auth.ts).
- Add the route's regex to `__bot_route_patterns` in [middleware.ts](../../../lua-aegis/middleware.ts) so middleware lets Bearer requests pass through.
- Use `models.ok_response` / `models.err_response` for the envelope.
- For identifier-flexible routes, call `resolve_user_identifier` and surface the `kind` field in the response so callers know how their input was matched.
- Sync wait endpoints cap at 25 s (under CF/proxy 30 s). Document `pending` in the response shape.
