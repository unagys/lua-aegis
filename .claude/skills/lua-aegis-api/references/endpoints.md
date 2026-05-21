# Lua Aegis API — Endpoint Reference

Full request / response examples for every `/api/v3` endpoint. All Bearer-auth
routes use `Authorization: Bearer <api_key>`. Responses below show the **inner
`data` field** — the full envelope is `{ success: true, data: <below> }`.

---

## §0 — Account / `me`

### `GET /api/v3/me/account`

```jsonc
{
  "account": {
    "id"             : "f8a3c2d1-7e4b-4d8f-91c2-3a4b5c6d7e8f",
    "discord_id"     : "300267384055271531",
    "username"       : "syn32crypt",
    "plan"           : "Pro+",
    "server_region"  : "asia-southeast1",
    "reg_date_unix"  : 1735603200,
    "api_key_expire" : null
  }
}
```

### `GET /api/v3/me/projects`

```jsonc
{
  "projects": [
    {
      "uuid"        : "da36724e-029f-4b39-9391-6e94063d00e2",
      "name"        : "Cosmic Hub",
      "description" : "Main hub script collection",
      "scripts": [
        { "uuid": "8f2a3b4c-...", "name": "CDID Helper", "version": "1.4.2" }
      ],
      "user_count"  : 142
    }
  ]
}
```

### `GET /api/v3/accounts/{account_uuid}/details` *(cookie auth, dashboard frontend)*

Webhooks intentionally omitted — fetch via `/projects/{uuid}/webhooks`.

```jsonc
{
  "success": true,
  "account": {
    "uuid"            : "...",
    "email"           : "...",
    "reg_discord_id"  : "...",
    "plan"            : "enterprise",
    "reg_date_unix"   : 1777474473,
    "expiry_date_unix": 1780117549,
    "server_region"   : "us-east",
    "account_id"      : "..."  // - api key (hex) -\\
  },
  "__projects": [
    {
      "uuid"          : "...",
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
      },
      "scripts": [
        {
          "uuid"                : "...",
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
  ]
}
```

---

## §1 — Users family (REST redesign)

Base: `/api/v3/projects/{project_uuid}/users`. All Bearer auth.

### `POST /users` — single whitelist

Request:
```jsonc
{ "discord_id": "867592202708582401", "note": "VIP", "expire_time": "+30d" }
```

Response:
```jsonc
{
  "success"      : true,
  "message"      : "Whitelisted",
  "generated_key": "AEGIS_a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6",
  "key_expire"   : 1765641600,
  "discord_id"   : "867592202708582401"
}
```

### `POST /users` — bulk whitelist

Request:
```jsonc
{ "discord_ids": ["867…401", "300…531"], "note": "Giveaway", "expire_time": "+7d" }
```

Response:
```jsonc
{
  "success" : true,
  "message" : "Bulk whitelist complete",
  "generated": [
    { "discord_id": "867…401", "generated_key": "AEGIS_aaa…", "key_expire": 1763049600 }
  ],
  "skipped" : [
    { "discord_id": "300…531", "reason": "already_whitelisted" }
  ]
}
```

### `PATCH /users` — update note / expiry

Request:
```jsonc
{ "script_key": "AEGIS_a1b2c3...", "note": "Refunded", "expire_time": "permanent" }
```

Response:
```jsonc
{ "success": true, "message": "User updated", "user_data": { "id": "...", ... } }
```

### `DELETE /users` — delete key

Request:
```jsonc
{ "script_key": "AEGIS_a1b2c3..." }
```

Response (claimed):
```jsonc
{ "success": true, "message": "Deleted user and revoked key" }
```

Response (unclaimed):
```jsonc
{ "success": true, "message": "Deleted unclaimed key" }
```

### `GET /users?limit=&offset=` — paginated list

Response:
```jsonc
{
  "users"      : [/* user_row[] */],
  "limit"      : 50,
  "offset"     : 0,
  "next_offset": 50    // - null when last page -\\
}
```

### `GET /users/{user_id|discord_id|script_key}` — full user data

Response:
```jsonc
{
  "success"   : true,
  "identifier": { "kind": "discord_id", "raw": "867…401" },
  "user_data" : { "id": "u_...", "user_key": "AEGIS_...", "status": "active", ... },
  "sessions"  : [
    { "session_id": "...", "place_id": "5475056496", "expires_at": 1762345600, "executions": 12, "started": true }
  ]
}
```

### `GET /users/get_sessions?discord_id=…` — alias

Response:
```jsonc
{
  "user_id": "u_...",
  "sessions": [
    {
      "session_id"  : "...",
      "session_data": {
        "place_id"   : "5475056496",
        "expires_at" : 1762345600,
        "executions" : 12,
        "started"    : true,
        "script_id"  : "8f2a3b4c-...",
        "metadata"   : { "executor": "MacSploit", "job_id": "..." },
        "created_at" : "2026-05-01T12:34:56Z"
      }
    }
  ]
}
```

### `POST /users/{id}/shutdown?message=…` — sync shutdown

Response:
```jsonc
{
  "success"     : true,
  "message"     : "All sessions terminated",
  "terminated"  : 3,
  "pending"     : 0,
  "elapsed_time": 17234
}
```

### `POST /users/{id}/message?title=…&message=…` — sync toast

Response:
```jsonc
{
  "success"     : true,
  "message"     : "All toasts delivered",
  "delivered"   : 2,
  "pending"     : 0,
  "elapsed_time": 18421
}
```

---

## §2 — Project add-ons

### `GET /projects/{uuid}/analytics?period=24h|7d|30d`

Response:
```jsonc
{
  "success"     : true,
  "period"      : "7d",
  "project_id"  : "da36724e-...",
  "summary"     : { "total_exec": 12453, "active_today": 318 },
  "exec_chart"  : [/* exec_chart_point[] */],
  "script_chart": [/* script_chart_point[] */],
  "daily_chart" : [/* exec_daily_point[] */],
  "top_games"   : [/* top_game_entry[] */],
  "platform_pie": [/* reward_pie_stat[] */],
  "executor_pie": [/* reward_pie_stat[] */],
  "top_region"  : [/* reward_region_stat[] */]
}
```

*Note: v1 returns owner-wide data; per-project precision is TODO.*

### `GET /projects/{uuid}/audit?limit=&before=`

Response:
```jsonc
{
  "success"   : true,
  "project_id": "da36724e-...",
  "events"    : [
    {
      "id"        : "...",
      "kind"      : "exec",
      "project_id": "da36724e-...",
      "script_id" : "8f2a3b4c-...",
      "user_id"   : "u_...",
      "place_id"  : "5475056496",
      "executor"  : "MacSploit",
      "region"    : "ID",
      "device"    : "Desktop",
      "metadata"  : null,
      "created_at": "2026-05-01T12:34:56Z"
    }
  ],
  "next_before": "2026-05-01T12:34:56Z",  // - null when last page -\\
  "note"       : "v1: exec events only (activity table). audit_log table for non-exec events is TODO."
}
```

### `GET /projects/{uuid}/webhooks`

Response:
```jsonc
{
  "project_id"    : "da36724e-...",
  "exec_logs_wh"  : "https://discord.com/api/webhooks/.../...",
  "alert_logs_wh" : null,
  "deploy_logs_wh": null
}
```

### `PATCH /projects/{uuid}/webhooks`

Request (any subset):
```jsonc
{
  "exec_logs_wh"  : "https://discord.com/api/webhooks/new/...",
  "alert_logs_wh" : "",        // - empty string clears the slot -\\
  "deploy_logs_wh": null       // - null = leave unchanged (omit instead) -\\
}
```

Response:
```jsonc
{
  "success"       : true,
  "project_id"    : "...",
  "exec_logs_wh"  : "https://discord.com/api/webhooks/new/...",
  "alert_logs_wh" : null,
  "deploy_logs_wh": null
}
```

---

## Legacy bot routes (still live)

The user-bot client at `lua-aegis-user-bot/src/integrations/api/lua_aegis.api.ts` calls these. They keep working until the bot migrates.

| Function                | Method | Path                                                                |
|-------------------------|--------|---------------------------------------------------------------------|
| `whitelist`             | POST   | `/users/whitelist`                                                  |
| `mass_whitelist`        | POST   | `/users/whitelist/mass`                                             |
| `unwhitelist`           | POST   | `/users/by-discord/{discord_id}/unwhitelist`                        |
| `reset_hwid`            | POST   | `/users/by-discord/{discord_id}/reset-hwid`                         |
| `redeem`                | POST   | `/users/redeem`                                                     |
| `user_stats`            | GET    | `/users/by-discord/{discord_id}/stats`                              |
| `user_sessions`         | GET    | `/users/by-discord/{discord_id}/sessions`                           |
| `session_shutdown`      | POST   | `/sessions/{session_id}/shutdown`                                   |
| `session_message`       | POST   | `/sessions/{session_id}/message`                                    |

When migrating: legacy `whitelist` → new `POST /users` (single body). Legacy
`session_shutdown` (per-session) is retained alongside the new user-level
`POST /users/{id}/shutdown`.
