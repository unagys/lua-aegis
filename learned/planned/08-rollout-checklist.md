# 08 — Rollout checklist (5-day plan)

## Day 1: DB + DAL + admin scaffolding

- [ ] `npm run db:backup` ← always before migrations.
- [ ] Write migration `050_rewards.sql` + `051_reward_flow.sql` + `052_reward_blacklist.sql` + `053_reward_analytics.sql`.
- [ ] Apply migrations against dev DB; verify schema.
- [ ] Write DAL files: `dal/rewards.ts`, `dal/reward_checkpoints.ts`, `dal/reward_provider_credentials.ts`, `dal/reward_clicks.ts`, `dal/reward_completions.ts`, `dal/reward_blacklist.ts`, `dal/reward_analytics.ts`.
- [ ] Extend [`controller/v3/rewards/v3.rewards.controller.ts`](../../lua-aegis/controller/v3/rewards/v3.rewards.controller.ts) to actually return data (replace `rewards: []` stub).
- [ ] Run `npx tsc --noEmit` — clean.

## Day 2: Admin CRUD

- [ ] POST/PUT/DELETE for rewards, checkpoints, credentials, blacklist (see [`03-admin-api.md`](./03-admin-api.md) endpoint table).
- [ ] `/activate` endpoint with transaction.
- [ ] Wire CRUD modals in [`rewards/page.tsx`](../../lua-aegis/app/(dashboard)/rewards/page.tsx) (the `create_cp_state`, `edit_rw_state`, `del_cp_state`, `del_rw_state` already exist; just need `onPress` handlers calling the new endpoints via `csrf_fetch`).
- [ ] Smoke test: create reward → add 2 checkpoints → switch active → delete one → see UI update.

## Day 3: Public flow plumbing

- [ ] Add `/api/v3/r/*` and `/r/*` to `__public_paths` in [`middleware.ts`](../../lua-aegis/middleware.ts).
- [ ] Build endpoints: `/bootstrap`, `/start`, `/step/[idx]`, `/callback`, `/finish`.
- [ ] Build landing page `app/r/[slug]/page.tsx` + done page `app/r/[slug]/done/page.tsx`.
- [ ] Wire Linkvertise + Work.ink + Lootlabs adapters.
- [ ] Smoke test end-to-end with a real Linkvertise short link.

## Day 4: Anti-bypass + Discord OAuth gate

- [ ] Cloudflare Turnstile sitekey/secret in env.
- [ ] IPQS API key + helper `check_vpn(ip)`.
- [ ] Browser/country normalization.
- [ ] Cooldown enforcement.
- [ ] `max_keys` daily counter.
- [ ] Discord OAuth gate (only if `require_dc_oauth2=true` on the reward).
- [ ] Stamp every `reward_clicks` row with all the signals.

## Day 5: Analytics + monitoring + polish

- [ ] Cron script `scripts/cron/reward_analytics_rollup.ts`.
- [ ] Wire dashboard read path to `reward_analytics_daily`.
- [ ] Add logging dashboard / Supabase queries to spot abuse trends.
- [ ] Tune `fraud_score` thresholds with real traffic.
- [ ] Document everything in `lua-aegis/docs/rewards.md` for future maintainers.

## Verification

- [ ] `npx tsc --noEmit` — zero source errors.
- [ ] `npm run lint` — zero warnings.
- [ ] Smoke test: paste real Linkvertise short link → walk the flow → get key → use key in actual Roblox executor.
- [ ] Negative case: bypass.tools attempt → blocked by IP fraud_score → `reward_clicks.status='blocked'` logged.
- [ ] Switch reward A → reward B → verify only B is active in `rewards.active = true` (UNIQUE partial index enforces).
- [ ] Cron rollup runs nightly + dashboard charts populate with yesterday's data.

## Out of scope (v1.1+)

- Streak rewards.
- User time-tier picker (`/r/<slug>` shows "Get 4h" vs "Get 24h" buttons).
- Shop webhook integration (SellAuth, Sellix).
- Discord bot `/reward *` commands.
- Stub adapter fill-in for Shrtfly / ShrinkEarn / Kicia / Rinku / Lockr / BstShrt (slot in via the existing `PROVIDER_ADAPTERS` registry).
- "Forgot my key" recovery flow (`allow_forget`).
- FingerprintJS Pro `incognito` signal (requires paid tier; `block_incognito` is a no-op in v1).

## Risks to flag before each phase

- **Day 1**: Verify the `UNIQUE INDEX rewards_one_active_per_project` works in Supabase Postgres (partial unique indexes need recent PG versions; Supabase is on 15+ so OK).
- **Day 2**: The `/activate` endpoint MUST be a transaction. Easy to forget; the constraint will reject otherwise.
- **Day 3**: Public-path middleware change is a security boundary. Double-check the matcher pattern only opens `/r/*` and `/api/v3/r/*`, not adjacent paths.
- **Day 3**: Linkvertise's 10-second hash window. Our `/callback` must verify + 302 within that window. No slow middleware on this path.
- **Day 4**: Discord OAuth gate adds round-trip latency. If `require_dc_oauth2=true`, the user has 2 redirects to handle. UX-test on slow mobile networks.
- **Day 5**: Cron is idempotent (`ON CONFLICT`), but be careful about timezone — `CURRENT_DATE` uses server timezone. Stick to UTC throughout.

## File-by-file checklist

```
lua-aegis/
├── core/
│   ├── database/
│   │   ├── migrations/
│   │   │   ├── 050_rewards.sql                              [day 1]
│   │   │   ├── 051_reward_flow.sql                          [day 1]
│   │   │   ├── 052_reward_blacklist.sql                     [day 1]
│   │   │   └── 053_reward_analytics.sql                     [day 1]
│   │   └── dal/
│   │       ├── rewards.ts                                   [day 1]
│   │       ├── reward_checkpoints.ts                        [day 1]
│   │       ├── reward_provider_credentials.ts               [day 1]
│   │       ├── reward_clicks.ts                             [day 1]
│   │       ├── reward_completions.ts                        [day 1]
│   │       ├── reward_blacklist.ts                          [day 1]
│   │       └── reward_analytics.ts                          [day 5]
│   ├── integrations/
│   │   └── rewards/
│   │       ├── types.ts                                     [day 3]
│   │       ├── index.ts                                     [day 3]
│   │       └── providers/
│   │           ├── linkvertise.ts                           [day 3]
│   │           ├── workink.ts                               [day 3]
│   │           ├── lootlabs.ts                              [day 3]
│   │           ├── shrtfly.ts                               [day 3 stub]
│   │           ├── shrinkearn.ts                            [day 3 stub]
│   │           ├── kicia.ts                                 [day 3 stub]
│   │           ├── rinku.ts                                 [day 3 stub]
│   │           ├── lockr.ts                                 [day 3 stub]
│   │           └── bstshrt.ts                               [day 3 stub]
│   └── security/
│       └── anti_bypass.ts                                   [day 4]
├── controller/
│   └── v3/
│       └── rewards/
│           ├── v3.rewards.controller.ts                     [day 1 extend]
│           ├── v3.rewards_crud.controller.ts                [day 2]
│           └── v3.rewards_public.controller.ts              [day 3]
├── app/
│   ├── api/v3/
│   │   ├── rewards/
│   │   │   ├── [uuid]/route.ts                              [exists]
│   │   │   ├── [uuid]/[reward_id]/route.ts                  [day 2]
│   │   │   ├── [uuid]/[reward_id]/activate/route.ts         [day 2]
│   │   │   ├── [uuid]/[reward_id]/checkpoints/route.ts      [day 2]
│   │   │   ├── [uuid]/[reward_id]/checkpoints/[cp_id]/route.ts [day 2]
│   │   │   ├── [uuid]/credentials/route.ts                  [day 2]
│   │   │   ├── [uuid]/credentials/[cred_id]/route.ts        [day 2]
│   │   │   ├── [uuid]/[reward_id]/blacklist/route.ts        [day 2]
│   │   │   └── [uuid]/[reward_id]/blacklist/[id]/route.ts   [day 2]
│   │   └── r/
│   │       └── [slug]/
│   │           ├── bootstrap/route.ts                       [day 3]
│   │           ├── start/route.ts                           [day 3]
│   │           ├── step/[idx]/route.ts                      [day 3]
│   │           ├── callback/route.ts                        [day 3]
│   │           └── finish/route.ts                          [day 3]
│   └── r/
│       └── [slug]/
│           ├── page.tsx                                     [day 3]
│           └── done/page.tsx                                [day 3]
├── scripts/
│   └── cron/
│       └── reward_analytics_rollup.ts                       [day 5]
├── middleware.ts                                            [day 3 edit — add /r/*]
└── docs/
    └── rewards.md                                           [day 5]
```
