# 08 — Discord bot command surface

## Command surface (verbatim from `/discord-bot/setup.md`)

### Setup & configuration

| Command | Who | What it does |
|---|---|---|
| `/kssetup` | Server owner only | Pairs the Discord guild with a JUNKIE account dashboard. One-time bind. |
| `/customize` | Whitelisted staff | Edit bot avatar/bio/nickname per-guild. |
| `/setscript <service> <provider> [hide-get-key]` | Whitelisted staff | Install the "key panel" message in current channel with buttons to claim/redeem. |

### Key management

| Command | Who | What it does |
|---|---|---|
| `/generatekey <provider> [amount] [premium]` | Whitelisted staff | Mint key(s); bulk supported. |
| `/redeem-key <key>` | Any member | User self-redeems a purchased/granted key → bot creates Key row with their `discord_id`. |

### Access control

| Command | Who | What it does |
|---|---|---|
| `/whitelist add @user` | Server owner | Add staff (gives access to admin commands). |
| `/whitelist remove @user` | Server owner | Remove staff. |
| `/whitelist list` | Server owner | List staff. |
| `/whitelist premium-add @user` | Server owner | Grant premium access on premium-only panels + auto-generate keys on default panels. |
| `/whitelist premium-remove @user` | Server owner | Revoke premium. |
| `/whitelist premium-list` | Server owner | List premium users. |

### Server administration

| Command | Who | What it does |
|---|---|---|
| `/setroles setup` | Server owner | Configure auto-role assignment on key redemption (e.g. assign `@Customer` role). |
| `/setroles remove` | Server owner | Remove role mapping. |
| `/setroles toggle` | Server owner | Enable/disable auto-role assign. |
| `/setroles view` | Server owner | Show current mapping. |
| `/hwid reset` | Whitelisted staff | Reset user hardware identifiers. |
| `/overview` | Whitelisted staff | Display key system analytics (keys generated, active sessions, etc.). |
| `/info providers` | Anyone | List provider counts. |
| `/info services` | Anyone | List service counts. |

## Permission model

Two-tier access:

1. **Server Owner** = guild owner OR has `Manage Guild`. Required for initial setup via `/kssetup` and all `/whitelist *` / `/setroles *` commands.
2. **Whitelisted staff** = added via `/whitelist add`. Can execute admin commands like `/generatekey`, `/setscript`, `/customize`, `/hwid reset`, `/overview`.

Separate from staff: **Premium users** added via `/whitelist premium-add`. They can:

> *"This allows key redemption on premium panels & automatic key generation in default panels."*

## Mapping to existing `lua-aegis-user-bot`

`lua-aegis-user-bot` already exists with `/whitelist`, `/view_session`, `/kill_session`, `/message_session`, etc. Adding rewards-related commands fits the existing `features/commands/` pattern.

### New commands to add

```
src/features/commands/rewards/
├── reward_setup.commands.ts          (≈ /setscript)
├── reward_redeem.commands.ts         (≈ /redeem-key)
├── reward_generate_key.commands.ts   (≈ /generatekey, bulk)
├── reward_whitelist.commands.ts      (≈ /whitelist add|remove|list|premium-*)
├── reward_setroles.commands.ts       (≈ /setroles setup|remove|toggle|view)
├── reward_hwid_reset.commands.ts     (≈ /hwid reset)
├── reward_overview.commands.ts       (≈ /overview)
└── reward_info.commands.ts           (≈ /info providers|services)
```

These reuse the existing `lua_aegis.api` HTTP layer to call into the new `/api/v3/rewards/*` endpoints. Follow the panel pattern from [`lua-aegis-user-bot/src/features/commands/whitelist/`](../lua-aegis-user-bot/src/features/commands/whitelist/) — buttons + modals + select-menus per command.

### Panel-message pattern (existing convention)

JUNKIE's `/setscript` installs a persistent "panel" message in the channel with buttons. `lua-aegis-user-bot` already has [`shared/managers/guild_panels.manager.ts`](../lua-aegis-user-bot/src/shared/managers/guild_panels.manager.ts) — the rewards panel should plug into that same registry so it survives bot restarts.
