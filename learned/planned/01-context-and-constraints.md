# 01 — Context & constraints

## What `lua-aegis` already has

Read these before touching anything:

| File | What it gives you |
|---|---|
| [`models/idx/rewards.models.ts`](../../lua-aegis/models/idx/rewards.models.ts) | `reward_item_api`, `reward_checkpoint`, `reward_settings`, `reward_analytics`, `rewards_response` — keep these names. |
| [`controller/v3/rewards/v3.rewards.controller.ts`](../../lua-aegis/controller/v3/rewards/v3.rewards.controller.ts) | `handle_rewards(req, { uuid })` — extend, don't rewrite. |
| [`app/(dashboard)/rewards/page.tsx`](../../lua-aegis/app/(dashboard)/rewards/page.tsx) | The whole admin UI is built; backend just needs to feed it the same shape it currently mocks. |
| [`core/database/dal/users.ts`](../../lua-aegis/core/database/dal/users.ts) | Pattern for new DAL files. |
| [`core/database/migrations/034_session_binding.sql`](../../lua-aegis/core/database/migrations/034_session_binding.sql) | Migration style. |
| [`lib/utils.ts`](../../lua-aegis/lib/utils.ts) | `csrf_fetch`, `cn`. |
| [`middleware.ts`](../../lua-aegis/middleware.ts) | Add `/api/v3/r/*` and `/r/*` to `__public_paths` so they bypass JWT auth. |

## Provider list (matches `__provider_options` in the UI)

```ts
const __PROVIDERS = [
  { id: 'Linkvertise', name: 'Linkvertise', adapter: 'linkvertise' },
  { id: 'Work.ink',    name: 'Work.ink',    adapter: 'workink'     },
  { id: 'Lootlabs',    name: 'Lootlabs',    adapter: 'lootlabs'    },
  { id: 'Shrtfly',     name: 'Shrtfly',     adapter: 'shrtfly'     },
  { id: 'ShrinkEarn',  name: 'ShrinkEarn',  adapter: 'shrinkearn'  },
  { id: 'Kicia.net',   name: 'Kicia.net',   adapter: 'kicia'       },
  { id: 'Rinku.pro',   name: 'Rinku.pro',   adapter: 'rinku'       },
  { id: 'Lockr.so',    name: 'Lockr.so',    adapter: 'lockr'       },
  { id: 'BstShrt',     name: 'BstShrt',     adapter: 'bstshrt'     },
] as const
```

Day-1 implements the first three. The remaining six get stub adapters that return `not_implemented` so creating a checkpoint with them shows a friendly admin warning until the adapter lands.

## Settings the UI already exposes

```ts
interface reward_settings {
  reward_duration   : number    // seconds (UI converts hours → seconds at edit time)
  allow_extend      : boolean   // permit re-claim before key expires to extend the timer
  max_keys          : number    // max keys this reward can issue per day (0 = unlimited)
  max_hours         : number    // max key TTL ceiling in hours (0 = no cap)
  allow_forget      : boolean   // allow "forgot my key" recovery flow
  block_vpn         : boolean
  block_incognito   : boolean
  require_dc_oauth2 : boolean
  fingerprinting    : boolean   // enable FingerprintJS server-side check
  blocked_browsers  : string[]  // matches __browser_options ids
  blocked_countries : string[]  // ISO 3166-1 alpha-2 codes (matches __country_options)
  cooldown          : number    // seconds (UI converts hours → seconds)
}
```

Don't invent new settings fields. Every config knob comes through this struct.

## What we DON'T import from JUNKIE

| JUNKIE feature | Why we skip it |
|---|---|
| Service/Provider/Integration 3-layer hierarchy | The lua-aegis UI is already flat (Reward → Checkpoint). One fewer concept to teach users. |
| `keyless_mode` + `keyless_weekdays` | No UI for it. Project visibility already covers "let everyone in." |
| `is_premium` flag | Lua-aegis already has tiered accounts via [`account.plan`](../../lua-aegis/models/idx/account.models.ts); premium gating works at the project level, not the reward level. |
| `user_select_mode` + tiered earn-X-hours | Not in v1 UI. Single-tier rewards (one duration per reward) — owners can create multiple rewards with different durations and Switch between them. |
| `streak_*` | No UI. Defer until v1.1 if users ask. |
| Shop webhooks + custom-condition DSL | No UI yet. The /sell flow integration is a separate sprint. |
| `/setroles` Discord auto-role assignment | Bot-side concern, not backend. |
| Multiple-providers-active per service | Lua-aegis is one-active-per-project. Simpler mental model. |
