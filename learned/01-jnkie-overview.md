# 01 — JUNKIE (jnkie.com) overview

## What is JUNKIE?

> *"The most reliable whitelist and protection service for Roblox developers — HWID-bound keys, multi-step ad verification, real-time analytics, and a full SDK."*
> — jnkie.com tagline

JUNKIE is a **SaaS key-system + reward-locker platform** for Roblox script developers. It sits between three parties:

```
script owner  →  JUNKIE  →  script user
                    ↑
                    └── ad provider (Linkvertise / Work.ink / Lootlabs /
                                      Lockr / ShrtFly / ShortJambo /
                                      Cuty.io / ShrinkEarn)
```

## Value chain

| Party | Gets | Pays |
|---|---|---|
| **Script owner** | Monetization (ad revenue share), key system, HWID binding, analytics, Discord bot to manage users, optional shop-integration to sell premium keys. | Time (configure providers/services). Free tier exists. Premium tier raises limits. |
| **Script user** | A time-bounded key (e.g. 24h) to run a paid Roblox script. Permanent free access if they complete multiple checkpoints. | Watches ads / completes captchas / Discord-joins through Linkvertise/Work.ink/Lootlabs. |
| **Ad provider** | Traffic + CPM revenue (shared with script owner). | Standard rev-share. |

## Three "service modes"

1. **Keyed (default)** — user must obtain a key via provider checkpoints. Key is HWID-bound and time-bounded.
2. **Keyless** — anyone can run the script (no validation). Used during promo windows. JUNKIE warns *"permanent keyless setups are not supported"*. Also supports `keyless_weekdays: [0..6]` so e.g. "Mondays are free" — partial-keyless schedule.
3. **Premium-only** — gates execution to Discord-whitelisted premium users (no provider step). Owner runs `/whitelist premium-add @user` in the Discord bot. Useful for paid-only scripts.

## "Mixed" / sequenced provider flow

Multiple providers can be **chained in one flow** (`integration_sequence: integer[]` on the Provider model). E.g. step 1 = Linkvertise, step 2 = Work.ink. User completes all in order. Reorderable any time. This is what unlocks "earn 24h" vs "earn 6h" tiers — more steps = longer reward (`user_time_selection_options` per-tier with `required_checkpoints`).

## Pricing

- **Free tier:** generous Scripts / Services / Providers / Obfuscations limits. No credit card required.
- **Premium tier:** every limit raised + unlocks advanced analytics.

## Critical insight for `lua-aegis`

The existing [`rewards.models.ts`](../lua-aegis/models/idx/rewards.models.ts) is **already aligned with this pattern** but uses different vocabulary:

| JUNKIE | lua-aegis |
|---|---|
| Service | (already exists) Project |
| Provider | `reward_item_api` (the configured flow) |
| Integration (in `integration_sequence`) | `reward_checkpoint` |
| Key | `users` row + `user_key` (already exists, just needs `reward_id` link) |
| HwidBan | (needs new table — closest is `banned_hwids` in `migrations/037`) |
| LiveSession | (already exists) `sessions` table |

→ The backend implementation is mostly **a new `rewards_*` DAL + new DB tables + a public flow controller + per-provider verifier modules**. The existing loader/auth pipeline doesn't change.
