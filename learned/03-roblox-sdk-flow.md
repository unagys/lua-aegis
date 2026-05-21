# 03 — Roblox SDK flow

## Four setup modes

1. **Inline UI** — UI is loaded from `https://jnkie.com/sdk/library.lua` (obfuscated, owner doesn't customize). Owner just configures `Junkie.service`, `Junkie.identifier`, `Junkie.provider`. Key flow lives inside the SDK's UI library.

2. **External Loader** — owner hosts their own loader (GitHub/Pastebin) that renders custom UI, calls `Junkie.check_key(userInput)`, then sets `getgenv().SCRIPT_KEY = validatedKey` before doing `loadstring(game:HttpGet("https://api.jnkie.com/api/v1/luascripts/.../download"))()`.

3. **Keyless** — `getgenv().SCRIPT_KEY = "KEYLESS"` is set before the loadstring runs. Server accepts any key when `keyless_mode=true` (or any matching `keyless_weekdays`).

4. **Premium-Only** — service is `is_premium=true` + integration has fake credentials (so no one can complete the provider step). Access is gated by `/whitelist premium-add` in Discord bot, which writes a Key with `is_premium=true, discord_id=<theirs>`.

## External Loader: full Lua code (verbatim from `/roblox-sdk/external-loader.md`)

```lua
local Junkie     = loadstring(game:HttpGet("https://jnkie.com/sdk/library.lua"))()
getgenv().SCRIPT_KEY = validatedKey
loadstring(game:HttpGet("https://api.jnkie.com/api/v1/luascripts/.../download"))()
```

## SDK surface

| Field/Fn | Purpose |
|---|---|
| `Junkie.service` | service name |
| `Junkie.identifier` | service id |
| `Junkie.provider` | "Mixed" / specific provider name |
| `Junkie.get_key_link()` | returns URL where user goes to earn a key |
| `Junkie.check_key(userKey)` | returns `{valid: boolean, error?: 'HWID_BANNED'|'HWID_MISMATCH'|...}` |

## Runtime globals populated by SDK

| Global | Type | Purpose |
|---|---|---|
| `getgenv().SCRIPT_KEY` | string | the validated key |
| `JD_IS_PREMIUM` | boolean | premium-tier indicator |
| `JD_EXPIRES_AT` | number (unix s) | key expiry timestamp |
| `JD_DISCORD_ID` | string | if user linked via Discord OAuth |
| `JD_DISCORD_USERNAME` | string | if user linked via Discord OAuth |
| `JD_CREATED_AT` | number (unix s) | key creation timestamp |
| `JD_REASON` | string | `"Key validation"` / `"Keyless"` |

## End-to-end happy path

1. User runs the loader in their executor.
2. Loader fetches SDK → renders UI (or external) → calls `Junkie.get_key_link()` → opens browser to **JUNKIE landing page** (e.g. `jnkie.com/key/<service_slug>`).
3. Landing page shows checkpoint chain UI; first checkpoint redirects to Linkvertise.
4. User watches ad → Linkvertise redirects back with `?hash=<64hex>`.
5. JUNKIE server POSTs to `publisher.linkvertise.com/api/v1/anti_bypassing?token=<auth>&hash=<hash>` → gets `TRUE` → mark checkpoint complete.
6. Repeat for subsequent checkpoints (Work.ink token GET, Lootlabs hash, etc.).
7. After all checkpoints in `integration_sequence` (or `required_checkpoints` for the chosen tier), JUNKIE creates a Key with the right `validity_minutes` + binds to HWID (or defers HWID binding to first script execution).
8. User pastes key in executor UI → loader calls `Junkie.check_key` → SDK calls JUNKIE API → returns `valid=true` + sets `getgenv().SCRIPT_KEY` → user-script loadstring runs.
9. Heartbeat: while script runs, SDK periodically pings `/live-users` → `lastBeat` updated; admin sees live activity in dashboard.

## HWID failure modes

- `HWID_BANNED` → device blacklisted globally (HwidBan table) → SDK does a hard kick.
- `HWID_MISMATCH` → key already has `hwid_limit` devices bound; user is on a new one. Owner can `/hwid reset` via Discord bot OR `POST /keys/{keyId}/reset-hwid`.

## Mapping to lua-aegis loader

`lua-aegis` already has the entire loader auth flow in [`controller/v9/v9.auth_init.controller.ts`](../lua-aegis/controller/v9/v9.auth_init.controller.ts). The rewards subsystem only needs to **mint a `users.user_key` row** when the public flow completes — the loader will accept it automatically since it already validates `user_key` against the `users` table. No changes to the loader template.
