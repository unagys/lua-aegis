# 07 — REST API reference (JUNKIE v2)

Full endpoint catalog. Use as template for `lua-aegis` admin API surface.

## `/services`

| Method | Path | Purpose |
|---|---|---|
| GET | `/services` | list |
| POST | `/services` | create (`name` required, ≤100 chars; `slug` optional 3-50) |
| GET | `/services/{id}` | get one |
| PUT | `/services/{id}` | partial update |
| DELETE | `/services/{id}` | remove |

**Example POST body:**
```json
{
  "name"            : "My Service",
  "description"     : "Service description",
  "is_premium"      : true,
  "slug"            : "my-service",
  "keyless_mode"    : true,
  "keyless_weekdays": [0, 1, 2]
}
```

## `/providers`

| Method | Path | Purpose |
|---|---|---|
| GET | `/providers` | list |
| POST | `/providers` | create (`name` + `key_valid_minutes` required) |
| GET | `/providers/{id}` | get one |
| PUT | `/providers/{id}` | partial update |
| DELETE | `/providers/{id}` | remove |

**Example POST bodies:**

```json
// Basic
{ "name": "Standard Access", "key_valid_minutes": 1440 }

// With user-select
{
  "name"                       : "Multi-Select Provider",
  "key_valid_minutes"          : 10080,
  "user_select_mode"           : true,
  "user_select_required"       : 3,
  "user_select_allow_duplicates": false
}

// With streak
{
  "name"                        : "Premium Streak",
  "key_valid_minutes"           : 525960,
  "streak_enabled"              : true,
  "streak_bonus_minutes_per_day": 60,
  "streak_max_bonus_hours"      : 168
}
```

## `/integrations`

| Method | Path | Purpose |
|---|---|---|
| GET | `/integrations` | list |
| POST | `/integrations` | create |
| GET | `/integrations/types` | list supported types: `linkvertise`, `work.ink`, `lootlabs`, `lockr`, `shrtfly`, `shortjambo`, `cuty.io`, `shrinkearn`, `discord`, `telegram`, `custom_webhook`, `email` |
| GET | `/integrations/{id}` | get one |
| PUT | `/integrations/{id}` | update |
| DELETE | `/integrations/{id}` | remove |

## `/keys`

| Method | Path | Purpose |
|---|---|---|
| GET | `/keys` | list, filters: `page, limit, discord_id, key, hwid, service_id, provider_id, status (active/used/expired/invalidated), expires_before, expires_after` |
| POST | `/keys` | create one. body: `provider_id` (required) + optional `service_id, key_name, validity_minutes, hwid|hwids, discord_id, is_premium, one_time_use, expiry_on_first_use, no_hwid, hwid_limit` |
| POST | `/keys/batch` | create N (1-100) at once. returns `string[]` of new key values |
| POST | `/keys/bulk-delete` | body `{ keys: [...] }` (ids or values), up to 1000 |
| GET | `/keys/{id}` | get detailed (includes `discord_redemption`) |
| PUT | `/keys/{id}` | update (`key_name, validity_minutes, expires_at, is_premium, one_time_use, expiry_on_first_use, no_hwid, hwid_limit, is_invalidated, hwids`) |
| DELETE | `/keys/{id}` | remove |
| POST | `/keys/{id}/reset-hwid` | clear all bound HWIDs |

## `/hwid-bans`

| Method | Path | Purpose |
|---|---|---|
| GET | `/hwid-bans` | list with pagination |
| POST | `/hwid-bans` | ban (`hwid` required, optional `reason`, `expires_at`, `invalidate_keys: bool`) |
| GET | `/hwid-bans/{id}` | get one |
| PUT | `/hwid-bans/{id}` | update reason/expires_at |
| DELETE | `/hwid-bans/{id}` | unban by ban id |
| DELETE | `/hwid-bans/by-hwid/{hwid}` | unban by hwid value |
| GET | `/hwid-bans/check/{hwid}` | check if banned (returns active ban or 404) |

## `/live-users`

| Method | Path | Purpose |
|---|---|---|
| GET | `/live-users` | active session counts grouped by scriptId for the authed user |
| GET | `/live-users/{scriptId}` | paginated active sessions (`page, limit (1-50, default 20), search` by roblox username substring) |

## Helper conventions

### Pagination

Every list endpoint accepts `page` (min=1) + `limit` (min=1, max=100) and returns:

```json
{
  "data": [ /* items */ ],
  "pagination": {
    "page"      : 1,
    "limit"     : 20,
    "total"     : 137,
    "totalPages": 7
  }
}
```

### Error

```json
{ "error": "Error message or error code" }
```

Lua-aegis equivalent: use the existing [`models/idx/response.models.ts`](../lua-aegis/models/idx/response.models.ts) `ok_response<T>` / `err_response` pair — no need to mimic JUNKIE's response envelope exactly.
