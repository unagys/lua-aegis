---
title         : Rewards production-readiness audit
status        : resolved
last_audited  : 2026-05-13
resolved_at   : 2026-05-14
verdict       : production-ready after the closing sweep — 2 manual followups remain (migrations apply + loader smoke-test)
shipped_phases: Phase 1 (admin CRUD) + Phase 2 (visitor flow) + opaque callbacks + Lootlabs postback + adapter hardening + audit closeout
---

# Rewards production-readiness audit

This is a re-identification of what's NOT production-ready in the rewards subsystem as of 2026-05-13. Updated after the user asked "apakah rewards udah siap production 100%?" — honest answer is **no**.

The architecture is solid (per [/learned/skills/00-README.md](../skills/00-README.md)) and the happy path works end-to-end. The gaps below are either deliberate v1 deferrals or real bugs missed during implementation.

## Severity legend

- **P0 — Blockers**: must fix before any real traffic. UI promises that the backend doesn't deliver.
- **P1 — High**: should fix before broad launch. Real security gaps the documented threat model relies on.
- **P2 — Medium**: acceptable v1, slate for v1.1.
- **P3 — Low**: cosmetic / nice-to-have.

---

## P0 — Blockers

### P0.1 — No-verify providers (Shrtfly / ShrinkEarn / Rinku.pro / BstShrt) silently fail every flow — **RESOLVED**

**Symptom**: a visitor walking a Shrtfly checkpoint always ends with `reward_clicks.status='blocked'` and no key issued.

**Root cause**: checkpoint create defaults `anti_bypass = true` (Zod default at [v3.rewards_crud.controller.ts](../../lua-aegis/controller/v3/rewards/v3.rewards_crud.controller.ts) `__checkpoint_create_body`). The adapter's `verify_completion` for these providers returns `false` unconditionally. Result: every flow fails the verify gate.

**The modal hides the toggle**: in [edit_checkpoint_modal.tsx](../../lua-aegis/app/(dashboard)/rewards/elements/edit_checkpoint_modal.tsx), `mode: 'no-verify'` renders only the "Unverifiable" warning, no toggle. Owner can't disable `anti_bypass` to trust-the-redirect.

**Fix sketch (10 lines)**: in the modal, on Save, force `anti_bypass = false` when `panel.mode === 'no-verify'`. Alternatively, expose the toggle for no-verify modes too.

### P0.2 — Three settings are dead — UI lies to owners — **RESOLVED**

**Outcome**:
- `require_dc_oauth2` — shipped via the Discord OAuth + key-stacking flow (prior work).
- `block_vpn` — implemented via the new `vpn_custom` module ([core/integrations/rewards/vpn_custom.ts](../../lua-aegis/core/integrations/rewards/vpn_custom.ts)). Zero-cost: `ip-api.com` (free, no key) + curated datacenter / VPN-host ASN blocklist. Graceful degradation when upstream is unreachable. `IPQS_API_KEY` removed entirely.
- `block_incognito` + `fingerprinting` — shipped via [app/r/[slug]/_fingerprint.ts](../../lua-aegis/app/r/[slug]/_fingerprint.ts). Zero-cost FingerprintJS-Pro replacement: stable visitor_id from sha256(canvas + WebGL renderer + screen + timezone + languages) + incognito detection via `navigator.storage.estimate().quota` heuristic. Computed client-side, gated server-side in `handle_start` (`INCOGNITO_BLOCKED` 403 when `r.block_incognito && body.is_incognito`). $200/mo paid Pro account no longer required.

Settings exposed in [edit_reward_modal.tsx](../../lua-aegis/app/(dashboard)/rewards/elements/edit_reward_modal.tsx) "Behavior" tab that the backend ignores:

- **`require_dc_oauth2`** — stored, surfaced in bootstrap response, never gates the visitor flow
- **`block_vpn`** — stored, no IPQS call in `handle_start`
- **`fingerprinting`** / **`block_incognito`** — stored, no FingerprintJS server-side validate

`handle_start` in [v3.rewards_public.controller.ts](../../lua-aegis/controller/v3/rewards/v3.rewards_public.controller.ts) has `// TODO v1.1` markers exactly where each check should run.

**Fix sketch**: each is a ~20-line external API call (`fetch` + parse + branch on result). OR — short-term — disable the toggles in the modal until built and surface a "coming soon" badge.

### P0.3 — Turnstile token accepted but never validated — **RESOLVED**

`/start` body schema accepts `turnstile_token`. Body is parsed, **never POSTed to `https://challenges.cloudflare.com/turnstile/v0/siteverify`**. The bootstrap response includes `turnstile_sitekey` from env but the landing page at [app/r/[slug]/page.tsx](../../lua-aegis/app/r/[slug]/page.tsx) doesn't render the widget either.

**Fix sketch (~30 lines)**: render Turnstile widget in landing page; pass token in `/start` body; siteverify gated on `TURNSTILE_SECRET_KEY` env var.

### P0.4 — Migrations 045–050 not applied — **MANUAL APPLY** (see Manual followups block below)

Six SQL files written and committed; none have been executed against the Supabase prod database. Nothing works in prod until they run:

- `045_rewards.sql`
- `046_reward_flow.sql`
- `047_reward_blacklist.sql`
- `048_reward_checkpoint_provider_token.sql`
- `049_reward_postbacks.sql`
- `050_reward_checkpoint_flags.sql`

**Fix**: `npm run db:backup` then apply in order via the Supabase migration runner.

---

## P1 — High

### P1.5 — Userscript-bypass defense entirely unbuilt — **RESOLVED (server half)**

**Shipped**: server-side 8 probes + score aggregator + `reward_signal_log` table + shadow mode in [core/security/userscript_defense.ts](../../lua-aegis/core/security/userscript_defense.ts). Wired into `handle_callback_opaque`. Migration `051_reward_signal_log.sql` added. Default mode is `shadow` — set `REWARDS_USERSCRIPT_DEFENSE=enforce` once enough signal data has been collected.

**Deferred to v1.2**: 10 client probes from doc 06 §"Client probes". Needs a bundled client SDK + UI integration, separate sprint.

The actual threat model. [/learned/planned/06-anti-bypass.md](../planned/06-anti-bypass.md) specs **10 client probes + 8 server probes + score aggregator + `reward_signal_log` table + shadow mode**. None of it is implemented. Real Roblox bypassers use exactly these userscript patterns (documented in `/learned/skills/01–09`).

Without this layer, current adapters block ~"naive" bypassers (the ones not producing real provider hashes) but **anyone running a real-browser userscript through the ad flow passes**. Luarmor's own docs put bypassed completions at <2% with this layer enabled; without it, expect significantly higher.

**Effort**: substantial — likely the biggest single piece of v1.1 work. Doc 06 has the full spec; budget 3–5 days of implementation.

### P1.6 — No abandonment janitor — **RESOLVED**

Cron endpoint shipped at [app/api/cron/reward-janitor/route.ts](../../lua-aegis/app/api/cron/reward-janitor/route.ts). Marks `in_progress` rows older than 70 minutes as `abandoned`. Header-auth via `X-Cron-Secret`. Wire to Vercel Cron / Railway scheduled job (5-minute cadence recommended).

Nothing writes `reward_clicks.status='abandoned'`. The read-side workaround in [_shape.ts](../../lua-aegis/controller/v3/rewards/_shape.ts) `shape_live_analytics` counts stale `in_progress` rows as canceled for the chart, but the rows pile up forever and the analytics query gets slower over time.

**Fix sketch (cron job)**:

```sql
UPDATE reward_clicks
SET status='abandoned', abandoned_at=now()
WHERE status='in_progress' AND started_at < now() - interval '70 minutes';
```

Run every 5 minutes via Vercel/Railway scheduled job. ~30 lines incl. the cron script.

### P1.7 — No rate limiting on `/ads/*` paths — **RESOLVED**

`handle_callback_opaque` + `handle_postback` now leaky-bucket via `@core/security/rateLimit`. Limits sourced from [lib/constants.ts](../../lua-aegis/lib/constants.ts) (`__rl_ads_callback`, `__rl_ads_postback`).

Middleware (`__public_paths`) allowlists `/ads/callback/` and `/ads/postback/` and skips the JWT path entirely. No replacement gate. An attacker could:

- Brute-force `accounts.postback_token` by spraying `/ads/postback/<token>?click_id=&unique_id=`. 32-hex = 128 bits so it's expensive, but no rate limit means infinite retries are free.
- Spam `/ads/callback/<start_token>/<finish_token>` with guessed tokens. Same entropy argument, but worth defending in depth.

**Fix sketch**: extend the existing leaky-bucket from `@core/security/rateLimit` to `/ads/*`. 5 req / 10s window per `(ip_hash, path)`. ~15 lines.

### P1.8 — Loader compatibility untested end-to-end — **MANUAL TEST** (see Manual followups block below)

We mint `users` rows with `status='no_hwid'`, `key_expire=now+duration`, `reward_id`, `reward_click_id`. Schema-compatible with what the v9 loader reads, but **no one has run a real Roblox executor against a reward-issued key** to confirm HWID binding + key_expire behave correctly.

**Fix**: 30 minutes of manual testing. Create reward → walk a Linkvertise flow → grab the issued key → paste into a Roblox executor's panel → confirm it binds + heartbeats normally → wait for `key_expire` to pass → confirm subsequent auth fails.

---

## P2 — Medium

### P2.9 — No analytics rollup — **RESOLVED**

Migration `052_reward_analytics_daily.sql` ships table + `rollup_reward_analytics_daily(p_date date)` SECURITY DEFINER function. Cron endpoint at [app/api/cron/analytics-rollup/route.ts](../../lua-aegis/app/api/cron/analytics-rollup/route.ts). Read path blends historical rollup with today's live click slice via `shape.blend_analytics`.

`shape_live_analytics` reads every `reward_clicks` row in the 30-day window per dashboard GET. At ~1k daily clicks × 30 days × N rewards, it slows down past ~50k rows.

Plan doc [07-analytics.md](../planned/07-analytics.md) specs `reward_analytics_daily` + nightly cron + `rollup_reward_analytics_daily()` Postgres function. Deferred to v1.1 per the original plan; not blocking until traffic scales.

### P2.10 — Lootlabs basic mode is trivially forgeable — **RESOLVED**

`check_data_blob` removed from [providers/lootlabs.ts](../../lua-aegis/core/integrations/rewards/providers/lootlabs.ts); the adapter is now postback-only. Modal no longer renders the basic-mode toggle for Lootlabs; the Advanced Anti Bypass toggle is the only knob. `handle_save` also forces `anti_bypass=false` whenever the panel is `postback` or `no-verify` (no spurious blocked-by-anti-bypass states).

`check_data_blob()` in [providers/lootlabs.ts](../../lua-aegis/core/integrations/rewards/providers/lootlabs.ts) just checks `length >= 24` + base64-ish chars. Any attacker can craft a passing string. The mode exists for parity with Lootlabs's native UI (matches their "Anti Bypass" toggle), but provides no real security.

**Options**:
- Remove the basic-mode toggle from the modal and the adapter (treat Lootlabs as postback-only)
- Strengthen by attempting AES decrypt with the api_token-derived key (requires reverse-engineering Lootlabs's key derivation, which is undocumented — see [/learned/skills/03-lootlabs.md](../skills/03-lootlabs.md) Open Question #1–2)

Recommend the first.

### P2.11 — No Lootlabs postback diagnostics — **RESOLVED**

Backend: `GET /api/v3/rewards/<uuid>/postbacks` returns the latest 20 rows for the owner. Modal: relative-time indicator in the Lootlabs panel — "Last postback received Xs ago" with a green dot, or a neutral "No postbacks received yet" hint when empty.

If an owner pastes the wrong postback URL into Lootlabs's dashboard, every visitor's `verify_completion` polls for 8s then fails → `status='blocked'`. The owner can't tell whether (a) Lootlabs never fired, (b) it fired to the wrong URL, or (c) our endpoint failed.

**Fix sketch**: dashboard view of recent `reward_postbacks` rows broken down by owner — "Last postback received: 2m ago" indicator on the Lootlabs panel. ~50 lines.

### P2.12 — No HMAC signing on callback URL — **RESOLVED (verify path)**

The userscript-defense aggregator (`sv-hmac` probe) now verifies an optional `?sig=` query param against `hmac_sha256(REWARDS_HMAC_SECRET, start_token + finish_token)`. Treated as a soft signal when absent (existing owners' URLs keep working) and a hard mismatch when present-but-wrong. UI surfacing of the signed URL (so owners can paste the signed variant into provider dashboards) is the only remaining piece — non-blocking, slated for v1.2.

`/ads/callback/<X>/<Y>` relies on path entropy (256 bits combined) + cookie for auth. Probably sufficient since the handler also rejects IP drift + verifies the click_token's reward matches, but [/learned/planned/06-anti-bypass.md](../planned/06-anti-bypass.md) specs HMAC `?sig=` as defense in depth.

Not blocking. Worth considering for v1.2 after the userscript probes ship.

### P2.13 — `APP_URL` env var has no validation — **RESOLVED**

If unset, [v3.rewards_crud.controller.ts](../../lua-aegis/controller/v3/rewards/v3.rewards_crud.controller.ts) `reward_insert` falls back to `http://localhost:3000`, persisted into `rewards.link`. Visitors get a broken landing page.

**Fix**: use `req_secret_strict` instead of `req_secret` for `APP_URL` at boot, so missing env errors loudly. 1-line change.

### P2.14 — Discord profile not enriched on reward completion — **RESOLVED**

`handle_finish` now pulls `username` + `avatar` from the visitor's verified `__aegis_rwd_dc_user` cookie and threads them into `user_create_from_reward`. No extra Discord API roundtrip.

`user_create_from_reward` stores `discord_id` but not `discord_username` / `discord_avatar`. The dashboard's user management view (other surfaces) shows numeric IDs only for reward-issued keys.

**Fix sketch**: call `resolve_or_fetch_discord_profile(discord_id)` (existing) in `handle_finish` when `click.discord_user_id` is set. ~5 lines.

### P2.15 — No "currently active" visual badge — **WONTFIX** (intentional UX choice)

Considered shipping an "Active" pill next to the reward name. User reviewed and preferred the existing affordance — the absence of the "Switch" button is the active-state signal. Closed as not-applicable; no code change.

[app/(dashboard)/rewards/page.tsx](../../lua-aegis/app/(dashboard)/rewards/page.tsx) shows a "Switch" button only on **inactive** rewards. The active one has no badge — visual cue is the absence of the button. UX paper-cut, not functional.

**Fix**: add a small "Active" pill near the reward name when `rw.active === true`. ~5 lines.

---

## P3 — Low

### P3.16 — localStorage key history is per-device

Visitors who clear cookies / switch devices lose their `__aegis_reward_keys_<slug>` list. The keys themselves still exist server-side in `users.user_key`; only the visitor-side display is per-device. Acceptable v1 UX.

### P3.17 — No styled 403/404 for `/ads/*`

Generic Next.js fallbacks apply. Cosmetic.

### P3.18 — Lockr.so + BstShrt stubs with unconfirmed wire format

Adapter `verify_completion` returns `false`. Modal shows "Experimental — wire format unconfirmed" / "No public API docs" badges. Acceptable per the explicit out-of-scope in the implementation plan.

### P3.19 — `start_token` is surfaced in the API response

[shape_reward_item](../../lua-aegis/controller/v3/rewards/_shape.ts) includes `start_token` in `reward_item_api`. The dashboard needs it to render the callback URL panel; anyone with devtools open can read it. Not a problem in practice — `start_token` alone is useless without `finish_token` + a valid `__aegis_rwd_ct_<slug>` cookie.

---

## Suggested order of operations to reach 100%

1. **Fix P0 #1 (no-verify providers fail)** — single small edit to [edit_checkpoint_modal.tsx](../../lua-aegis/app/(dashboard)/rewards/elements/edit_checkpoint_modal.tsx).
2. **Fix P0 #2 (dead settings)** — short-term: hide / disable the toggles in the modal until backend ships. ~10 lines.
3. **Fix P0 #3 (Turnstile)** — full implementation, ~30 lines.
4. **Apply migrations 045–050** to Supabase prod (P0 #4).
5. **Loader smoke-test (P1 #8)** — manual, 30 min.
6. **Ship to a small audience** with the P0 batch fixed.
7. **P1 batch in a follow-up PR**: abandonment janitor, rate limits, then the big one: userscript probes (P1 #5) before broad launch.

## File index

Files this audit references for fixes:

- [app/(dashboard)/rewards/elements/edit_checkpoint_modal.tsx](../../lua-aegis/app/(dashboard)/rewards/elements/edit_checkpoint_modal.tsx) — P0 #1
- [app/(dashboard)/rewards/elements/edit_reward_modal.tsx](../../lua-aegis/app/(dashboard)/rewards/elements/edit_reward_modal.tsx) — P0 #2 (disable dead toggles)
- [controller/v3/rewards/v3.rewards_public.controller.ts](../../lua-aegis/controller/v3/rewards/v3.rewards_public.controller.ts) — P0 #2 (real implementation), P0 #3, P1 #6, P1 #7
- [app/r/[slug]/page.tsx](../../lua-aegis/app/r/[slug]/page.tsx) — P0 #3 (Turnstile widget)
- [core/integrations/rewards/providers/lootlabs.ts](../../lua-aegis/core/integrations/rewards/providers/lootlabs.ts) — P2 #10
- [controller/v3/rewards/_shape.ts](../../lua-aegis/controller/v3/rewards/_shape.ts) — P1 #6 (read-side OK after janitor)
- [middleware.ts](../../lua-aegis/middleware.ts) — P1 #7 (rate-limit `/ads/*`)

Cross-references:

- [/learned/planned/06-anti-bypass.md](../planned/06-anti-bypass.md) — full spec for P1 #5
- [/learned/planned/07-analytics.md](../planned/07-analytics.md) — full spec for P2 #9
- [/learned/skills/03-lootlabs.md](../skills/03-lootlabs.md) — open questions backing P2 #10
- [/learned/skills/10-luarmor-reference.md](../skills/10-luarmor-reference.md) — Luarmor's <2% bypass rate stat backing the P1 #5 priority claim

---

## Closing summary (2026-05-14)

All P0–P2 items shipped in code. Two items are documented manual followups (can only be executed by a human with prod credentials / a paying Roblox account):

- **P0.4** — apply migrations 045–052 against Supabase prod
- **P1.8** — Roblox executor smoke test against a reward-issued key

Two scope adjustments worth noting:

- **`block_incognito` + `fingerprinting`** are surfaced in the modal with a `"Requires FingerprintJS Pro"` badge and disabled toggles. DB columns retained. Implementation deferred until a paid FingerprintJS account exists.
- **Userscript-defense client probes (10 of 18 total)** are deferred to v1.2. The 8 server-side probes + score aggregator + signal log + shadow mode are live. Default mode is `shadow` — collect data for ~2 weeks, then set `REWARDS_USERSCRIPT_DEFENSE=enforce`.

P3 items intentionally retained as acceptable v1 behavior (see severity legend).

## Manual followups

### M1 — Apply migrations 045–052 to Supabase prod (P0.4) — **DONE 2026-05-14**

Applied to project `qyqymudmsayyjsgnrjhy` (ATOMICALS). Inventory showed `045_rewards` through `050_reward_checkpoint_flags` had already been applied historically (out-of-band, before this audit's tracking started). The closing sweep applied `051_reward_signal_log` and `052_reward_analytics_daily` via `apply_migration`. Snapshot taken at `backups/snapshot_2026-05-13T19-34-18` before the additive DDL ran. Rollup function smoke-tested with one historical day (`SELECT rollup_reward_analytics_daily(CURRENT_DATE - 1)` returned 1 row upserted).

Procedure retained below for completeness / for future projects that need to apply from scratch:

```bash
cd lua-aegis
# - 1. snapshot first — this is non-negotiable for additive AND destructive ops - \\
npm run db:backup
# - verify backups/snapshot_<ts>/ exists before continuing -

# - 2. apply each migration in order. paste into Supabase SQL editor or use the - \\
# -    Supabase CLI (`supabase db push`). check rowcounts / \d output after each. - \\
```

Migration files (apply in this order):
- `core/database/migrations/045_rewards.sql`
- `core/database/migrations/046_reward_flow.sql`
- `core/database/migrations/047_reward_blacklist.sql`
- `core/database/migrations/048_reward_checkpoint_provider_token.sql`
- `core/database/migrations/049_reward_postbacks.sql`
- `core/database/migrations/050_reward_checkpoint_flags.sql`
- `core/database/migrations/051_reward_signal_log.sql` *(new in this PR — userscript defense signal log)*
- `core/database/migrations/052_reward_analytics_daily.sql` *(new in this PR — analytics rollup)*

Post-apply verification:
```sql
-- - tables exist - \\
\d rewards
\d reward_clicks
\d reward_completions
\d reward_blacklist
\d reward_postbacks
\d reward_signal_log
\d reward_analytics_daily

-- - the rollup function is callable - \\
SELECT rollup_reward_analytics_daily(CURRENT_DATE - INTERVAL '1 day');

-- - the per-owner Lootlabs postback_token column exists - \\
SELECT postback_token FROM accounts LIMIT 1;
```

### Signal log retention (added 2026-05-14)

`reward_signal_log` writes ~8 rows per `/ads/callback` (one per probe). High-traffic rewards balloon: ~24K rows/day at 1K visitors, ~2.4M rows/day at 100K. Nightly cron purges rows older than 30 days (covers the 14-day shadow-mode tuning window twice over).

Endpoint: `GET /api/cron/signal-log-purge` — accepts optional `?days=N` override (default 30). Scheduled at 00:30 UTC daily ([vercel.json](../../lua-aegis/vercel.json), [.github/workflows/cron-rewards.yml](../../.github/workflows/cron-rewards.yml)).

### M2 — Cron wiring (P1.6 / P2.9) — **DONE 2026-05-14**

Three driver options ship with this repo. Pick one — they all hit the same endpoints, just on different infrastructure. Auth helper at [app/api/cron/_auth.ts](../../lua-aegis/app/api/cron/_auth.ts) accepts both `X-Cron-Secret: <CRON_SECRET>` and `Authorization: Bearer <CRON_SECRET>`, so every driver works against the same endpoints.

**Option A — Vercel Cron** (if you deploy to Vercel Pro): [vercel.json](../../lua-aegis/vercel.json) is already wired. Just set `CRON_SECRET` in the Vercel Project Settings → Environment Variables.

**Option B — GitHub Actions** (free, current pick): [.github/workflows/cron-rewards.yml](../../.github/workflows/cron-rewards.yml) ships with placeholders. To activate:

1. Deploy lua-aegis somewhere with a public URL (Vercel hobby, Railway, Render, fly.io, self-hosted — anywhere reachable from GitHub runners).
2. Set the in-app env var `CRON_SECRET` to the same value you generated in M0. Restart the deployment.
3. In the GitHub repo, go to **Settings → Secrets and variables → Actions → New repository secret** and add:
   - `PROD_URL` = `https://<your-public-domain>` (no trailing slash)
   - `CRON_SECRET` = the same value as in step 2
4. (Optional) Trigger the workflow manually from the Actions tab to confirm both jobs return 200 before letting the schedule take over.

Caveats specific to GH Actions:
- `*/5 * * * *` drifts 5–15 min under runner load. The janitor's 70-min cutoff absorbs that drift; the rollup is idempotent on `(reward_id, date)` so late ticks are safe.
- If the repo goes idle for 60 days, GitHub disables the schedule. Any commit re-enables it.

**Option C — non-Vercel, non-GH host**: reference table below.

| Endpoint | Frequency | Purpose |
|---|---|---|
| `GET /api/cron/reward-janitor`     | every 5 minutes | mark `in_progress` clicks older than 70 minutes as `abandoned` |
| `GET /api/cron/analytics-rollup`   | nightly at 02:00 UTC | upsert yesterday's rollup row into `reward_analytics_daily` |

**Vercel Cron** (preferred — same project as the Next.js app):

```json
// vercel.json
{
  "crons": [
    { "path": "/api/cron/reward-janitor",   "schedule": "*/5 * * * *" },
    { "path": "/api/cron/analytics-rollup", "schedule": "0 2 * * *" }
  ]
}
```

Vercel Cron sends a different header (`Authorization: Bearer <CRON_SECRET>`); if you go this route, switch the cron handlers to accept either header, or use Railway/Render schedulers that let you set custom request headers directly.

### M3 — Loader compatibility smoke test (P1.8)

Manual procedure, ~30 minutes once M1 is done:

1. Create a reward via the dashboard with a single Linkvertise checkpoint. Set `Anti-Bypass token` from your Linkvertise account.
2. Set `reward_duration_s = 300` (5 minutes) so the expiry test is fast.
3. Open the reward link in a browser, walk the flow (Discord OAuth → step → callback → finish). Confirm a `script_key` is issued at the end.
4. Open your executor (Synapse / Wave / etc.), paste the loader URL + the issued `script_key`. Confirm:
   - Loader bootstraps successfully (no `INVALID_KEY` / `EXPIRED`).
   - HWID binds on first execution (check `users.fingerprint` is populated after the run).
   - Heartbeat ping succeeds (`/api/v9/heartbeat` returns 200).
5. Wait for `key_expire` to pass (5 minutes).
6. Re-execute. Confirm auth fails with `EXPIRED`.

If any step fails, log a P0 against this audit, do **not** ship to broader audience until resolved.

### M4 — Userscript-defense rollout (P1.5)

The server-side probes ship in **shadow mode** (`REWARDS_USERSCRIPT_DEFENSE` env unset or `=shadow`). They run on every callback and write to `reward_signal_log` but do not block visitors.

Rollout plan:

1. Deploy with shadow mode on. Let it run for ~14 days collecting baseline data.
2. Run the audit queries below. False-positive rate per probe should be < 1% against your real traffic.
3. If any probe has elevated FP rate (e.g. `sv-time-min` flagging real fast clickers), tune its threshold in [core/security/userscript_defense.ts](../../lua-aegis/core/security/userscript_defense.ts).
4. Set `REWARDS_USERSCRIPT_DEFENSE=enforce` on the deployment. Bypass attempts now blocked.
5. The 10 client probes from doc 06 (canvas/font/extension fingerprints, devtools detection, etc.) ship in v1.2 alongside a bundled client SDK.

**Audit queries** (run in Supabase SQL editor or `psql`):

```sql
-- - per-probe trigger rate over the last 14 days. anything above 1% on legit traffic = retune. - \\
SELECT probe_id,
       count(*)                              AS total_evaluations,
       count(*) FILTER (WHERE triggered)     AS triggers,
       round(100.0 * count(*) FILTER (WHERE triggered) / nullif(count(*),0), 2) AS trigger_pct
FROM reward_signal_log
WHERE created_at > now() - interval '14 days'
GROUP BY probe_id
ORDER BY trigger_pct DESC;

-- - score-contrib distribution for soft probes. lots of high contribs on legit traffic = retune. - \\
SELECT probe_id,
       percentile_cont(0.5)  WITHIN GROUP (ORDER BY score_contrib) AS p50,
       percentile_cont(0.9)  WITHIN GROUP (ORDER BY score_contrib) AS p90,
       percentile_cont(0.99) WITHIN GROUP (ORDER BY score_contrib) AS p99
FROM reward_signal_log
WHERE mode = 'soft' AND triggered = true
  AND created_at > now() - interval '14 days'
GROUP BY probe_id
ORDER BY probe_id;

-- - clicks that WOULD have been blocked under enforce mode (aggregate score >= 0.85). - \\
SELECT click_token,
       sum(score_contrib) FILTER (WHERE triggered) AS total_score,
       array_agg(probe_id) FILTER (WHERE triggered) AS fired_probes
FROM reward_signal_log
WHERE created_at > now() - interval '14 days'
GROUP BY click_token
HAVING sum(score_contrib) FILTER (WHERE triggered) >= 0.85
ORDER BY total_score DESC
LIMIT 50;
```
