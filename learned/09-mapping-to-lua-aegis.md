# 09 — JUNKIE ↔ lua-aegis side-by-side mapping

## Concept mapping

| Concept | JUNKIE | lua-aegis existing | Action needed |
|---|---|---|---|
| Tenant | User account | `accounts` table (already) | — |
| Script container | Service | `projects` table (already) | optionally add `is_premium`, `keyless_mode`, `keyless_weekdays`, `slug` cols |
| Key flow / reward | Provider | `reward_item_api` model (UI types only — no DB yet) | **NEW table `rewards`** |
| Checkpoint | Integration in `integration_sequence` | `reward_checkpoint` (UI types only — no DB yet) | **NEW table `reward_checkpoints`** |
| Provider account config (api keys for linkvertise etc.) | Integration row with `config` JSON | (none) | **NEW table `reward_integrations`** (per-owner credentials) |
| Generated key | Key | `users` row (`user_key`) + `unused_keys` (already) | add `reward_id`, `reward_checkpoint_chain_id` fk; reuse user_key as the script_key |
| HWID binding | HWID array on Key | (already in `users.fingerprint` + sessions binding migration 034) | — |
| HWID ban | HwidBan | `banned_hwids` table from migration 037 | — |
| Live session | LiveSession | `sessions` table (already) | — |
| Discord linkage | `discord_id` on Key + Discord OAuth2 | already exists across the platform | — |
| Shop webhook | webhook + HMAC | (none) | **NEW endpoint `/api/v3/rewards/webhooks/[wh_id]`** + HMAC verify util |

## Gaps to fill (in order)

1. **DB schema** — `rewards`, `reward_checkpoints`, `reward_integrations`, `reward_clicks` (audit click tokens), `reward_completions` (one per click_token after successful provider verify), `reward_webhooks`, `reward_webhook_events` (idempotency log).
2. **DAL** — `core/database/dal/rewards.ts`, `reward_integrations.ts`, `reward_clicks.ts`, `reward_completions.ts`, `reward_webhooks.ts`.
3. **Admin REST API** — `/api/v3/rewards/*` (CRUD for owner-side; already partly stubbed at [`v3.rewards.controller.ts`](../lua-aegis/controller/v3/rewards/v3.rewards.controller.ts)).
4. **Public REST API** — `/api/v3/r/[reward_slug]/start` (creates click_token + Turnstile gate) + `/api/v3/r/[reward_slug]/step/[idx]` (returns provider redirect URL) + `/api/v3/r/[reward_slug]/callback?hash=...&click_token=...` (verifies w/ provider, marks step complete) + `/api/v3/r/[reward_slug]/finish` (mints key).
5. **Public landing pages** — `app/r/[reward_slug]/page.tsx` (the user-facing checkpoint UI). Squircle modals already exist, so the look-and-feel is "free".
6. **Provider adapters** — `core/integrations/providers/{linkvertise,workink,lootlabs,...}.ts` implementing the shared `ProviderAdapter` interface from file 04.
7. **Anti-bypass middleware** — `core/security/anti_bypass.ts` (Turnstile siteverify + IPQS + FingerprintJS verify).
8. **Shop webhook receiver** — `/api/v3/rewards/webhooks/[id]` with HMAC verify + custom-condition evaluator.
9. **Bot commands** — add to `lua-aegis-user-bot/src/features/commands/rewards/` (mirroring the existing `whitelist/` shape).
10. **Loader integration** — `controller/v9/v9.auth_init.controller.ts` should accept a reward-claimed key the same way it accepts a manually-whitelisted key. **Likely zero changes needed** since `users.user_key` is the unifying primitive.

## What can be deferred to a v2 ship

- `streak_enabled` + `streak_*` fields on rewards (daily-login bonus minutes).
- `user_time_selection_options` (multi-tier "earn 4h / 24h / 7d" picker).
- Statistics API call to providers for cross-checking earnings (audit only — not user-facing).
- Telegram / Email integrations (Linkvertise + Work.ink + Lootlabs covers ≥95% of the market).
- `/setroles` Discord-role auto-assignment on key redemption.

Ship v1 with: rewards table, single-tier provider chain, Linkvertise+Work.ink+Lootlabs adapters, Turnstile + IPQS anti-bypass, public landing page, `/api/v3/rewards/webhooks/[id]` HMAC endpoint, Discord bot `/reward redeem` + `/reward generatekey` commands.

## Key files to reference during implementation

| File | Why |
|---|---|
| [`lua-aegis/models/idx/rewards.models.ts`](../lua-aegis/models/idx/rewards.models.ts) | Existing TS models — reuse the field names so the dashboard UI keeps working. |
| [`lua-aegis/controller/v3/rewards/v3.rewards.controller.ts`](../lua-aegis/controller/v3/rewards/v3.rewards.controller.ts) | Existing admin controller stub — extend, don't rewrite. |
| [`lua-aegis/app/(dashboard)/rewards/page.tsx`](../lua-aegis/app/(dashboard)/rewards/page.tsx) | Existing admin UI — already calls `/api/v3/rewards/[uuid]`. |
| [`lua-aegis/core/database/dal/users.ts`](../lua-aegis/core/database/dal/users.ts) | Pattern reference for new DAL files. |
| [`lua-aegis/core/database/migrations/034_session_binding.sql`](../lua-aegis/core/database/migrations/034_session_binding.sql) | Migration style guide. |
| [`lua-aegis/core/database/migrations/037_project_banned_hwids_banned_at_ip.sql`](../lua-aegis/core/database/migrations/037_project_banned_hwids_banned_at_ip.sql) | The existing `banned_hwids` table — reuse for HWID-ban functionality. |
| [`lua-aegis/lib/utils.ts`](../lua-aegis/lib/utils.ts) | `csrf_fetch`, `cn` — reuse on the public landing page. |
| [`lua-aegis/middleware.ts`](../lua-aegis/middleware.ts) | Add public `/api/v3/r/*` paths to `__public_paths` (no JWT auth on the user-facing flow). |
| [`lua-aegis-user-bot/src/features/commands/whitelist/`](../lua-aegis-user-bot/src/features/commands/whitelist/) | Pattern reference for new bot commands. |
