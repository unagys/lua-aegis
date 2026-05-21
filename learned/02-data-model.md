# 02 — JUNKIE data models (verbatim from `/rest-api/models.md`)

The entire entity catalog. Use as the spec when designing `lua-aegis` DB tables in file 10.

## Service (≈ lua-aegis Project)

```
id                  integer
name                string (1-100 chars)
description         string|null (≤500 chars)
user_id             integer (owner)
is_premium          boolean
keyless_mode        boolean
keyless_weekdays    int[]     // 0=Mon … 6=Sun
slug                string|null (3-50 chars, [a-z0-9_-]) — URL-friendly id
created_at          datetime
```

## Provider (≈ lua-aegis reward_item_api)

```
id                              integer
name                            string (2-100 chars)
user_id                         integer
service_id                      integer|null
is_active                       boolean
key_valid_minutes               integer|null         // null = forever; range 5..525960
user_select_mode                boolean
user_select_required            integer (1..50, default 1)
user_select_allow_duplicates    boolean
user_time_selection_enabled     boolean
user_time_selection_options     [{ id, label, hours, required_checkpoints }]
one_time_use                    boolean              // mutually exclusive w/ expiry_on_first_use
expiry_on_first_use             boolean
hwid_limit                      integer|null         // 1..100, 0/null = unlimited
streak_enabled                  boolean
streak_bonus_minutes_per_day    integer (1..1440, default 5)
streak_max_bonus_hours          integer (1..168, default 24)
streak_sync_provider_id         integer|null         // sync streaks across providers
integration_sequence            integer[]            // ordered checkpoint chain
created_at                      datetime
```

**Notable mechanics:**
- `user_time_selection_options` is the **"earn 4h / earn 24h / earn 7d" tiered reward picker** — user picks tier, system enforces `required_checkpoints` for that tier.
- `streak_enabled` — daily-login bonus minutes. `streak_sync_provider_id` lets multiple providers share streak data.
- `one_time_use` (key burns on first validation) vs `expiry_on_first_use` (key gets `expires_at = now + validity_minutes` on first use) are explicitly *mutually exclusive*.

## Integration (≈ lua-aegis reward_checkpoint)

```
id           integer
user_id      integer
type         string         // 'linkvertise' | 'work.ink' | 'lootlabs' | 'lockr' | 'shrtfly'
                            // | 'shortjambo' | 'cuty.io' | 'shrinkearn' | 'discord'
                            // | 'telegram' | 'custom_webhook' | 'email'
name         string
config       object         // type-specific (publisher_id, anti_bypass_token, etc.)
is_active    boolean
supported    boolean        // whether this type is supported in the flow
created_at   datetime
```

The `config` shape **varies per `type`**. JUNKIE's docs don't enumerate, but from per-provider pages:

| type | config shape |
|---|---|
| `linkvertise` | `{ publisher_id: string, anti_bypass_token: string (64 hex) }` |
| `work.ink` | `{ api_key: string, single_use: boolean }` |
| `lootlabs` | `{ api_token: string (64 hex), default_tier_id?: 1-4, default_number_of_tasks?: 1-5 }` |
| `discord` | `{ webhook_url: string, oauth_client_id?: string, oauth_secret?: string, required_guild_id?: string }` |

## Key (≈ lua-aegis users.user_key)

```
id                       integer
key_value                string
user_id                  integer
service_id               integer|null
provider_id              integer
expires_at               datetime|null
used_at                  datetime|null
is_premium               boolean
is_invalidated           boolean
one_time_use             boolean
expiry_on_first_use      boolean
validity_minutes         integer|null      // null = forever
no_hwid                  boolean
key_name                 string|null
hwid_limit               integer|null      // 0/null = unlimited
discord_id               string|null       // binds key to specific Discord user
created_at               datetime
service_name             string|null       // hydrated
provider_name            string|null       // hydrated
hwids                    HWID[]            // bound device list
keys_hwid                string[]          // convenience flat array
```

`KeyDetailed` extends with `discord_redemption: { discord_user_id, redemption_status, redeemed_at }`.

## HWID

```
hwid              string
executor_user_id  string|null       // some executors expose a stable account id
bound_at          datetime
bound_by          'api' | 'verify' | 'manual' | 'admin'
```

## HwidBan

```
id          integer
hwid        string
reason      string|null
created_at  datetime
expires_at  datetime|null     // null = permanent
```

Endpoint `POST /hwid-bans` accepts optional `invalidate_keys: true` → cascades `is_invalidated=true` on every key bound to this hwid.

## LiveSession (≈ lua-aegis sessions row)

```
sessionId       string
robloxUsername  string
robloxJobId     string
placeId         string
hwid            string
beatCount       integer
created         int64 (ms)
lastBeat        int64 (ms)
```

## Helper models

**Error**
```
error  string
```

**Pagination**
```
page         integer  min=1
limit        integer  min=1 max=100
total        integer  min=0
totalPages   integer  min=0
```
