# `/learned/planned/` — Rewards backend implementation plan

This is the **actionable plan** for implementing the rewards backend in `lua-aegis`. Companion to [`/learned/`](../) (which holds research notes on JUNKIE / Linkvertise / Work.ink / Lootlabs / anti-bypass). Read the research first if you need depth; come here for the build order.

## Reading order

### Part A — Build the thing (files 01–08)

| # | File | When to read |
|---|---|---|
| 01 | [`01-context-and-constraints.md`](./01-context-and-constraints.md) | First — orient on what exists + what's deliberately omitted. |
| 02 | [`02-data-model.md`](./02-data-model.md) | Before writing any migrations. |
| 03 | [`03-admin-api.md`](./03-admin-api.md) | When wiring `/api/v3/rewards/*`. |
| 04 | [`04-public-flow.md`](./04-public-flow.md) | When building the visitor flow. |
| 05 | [`05-provider-adapters.md`](./05-provider-adapters.md) | When integrating Linkvertise / Work.ink / Lootlabs. |
| 06 | [`06-anti-bypass.md`](./06-anti-bypass.md) | When wiring `block_vpn` / `fingerprinting` / etc. |
| 07 | [`07-analytics.md`](./07-analytics.md) | When the cron rollup needs to feed the dashboard charts. |
| 08 | [`08-rollout-checklist.md`](./08-rollout-checklist.md) | Day-by-day engineering execution plan. |

### Part B — Ship the thing to prod (files 09–16)

| # | File | When to read |
|---|---|---|
| 09 | [`09-end-to-end-flow.md`](./09-end-to-end-flow.md) | Canonical reference: frame-by-frame visitor journey with sequence diagrams + all failure-path branches. The "what does this system actually do" doc. |
| 10 | [`10-provider-deep-dive.md`](./10-provider-deep-dive.md) | Per-provider production specs: CPM economics, payout schedules, edge cases, support contacts. |
| 11 | [`11-failure-modes-and-recovery.md`](./11-failure-modes-and-recovery.md) | **On-call runbook.** 12 failure scenarios with detection + recovery procedures. |
| 12 | [`12-monitoring-and-alerting.md`](./12-monitoring-and-alerting.md) | What to instrument, what metrics to expose, alert thresholds, dashboards. |
| 13 | [`13-revenue-and-economics.md`](./13-revenue-and-economics.md) | Money flow, realistic CPM expectations, lua-aegis platform costs, profitability thresholds. |
| 14 | [`14-testing-strategy.md`](./14-testing-strategy.md) | How to QA without burning real impressions. Mock provider mode + load tests + bypass-tool red-teaming. |
| 15 | [`15-legal-compliance.md`](./15-legal-compliance.md) | GDPR, COPPA, country bans, ad disclosure, provider ToS compliance, DMCA. Pre-launch legal checklist. |
| 16 | [`16-production-launch-playbook.md`](./16-production-launch-playbook.md) | Phase 0–4 gated rollout: pre-launch → soft launch → closed beta → GA → post-launch hardening. Rollback procedure. |

## TL;DR

- **Vocabulary:** lua-aegis says `reward + checkpoint`, NOT `service + provider + integration`. Match the existing UI everywhere.
- **Active reward:** exactly one per project; "Switch" deactivates the previous. No multi-active.
- **Provider list (v1):** Linkvertise + Work.ink + Lootlabs (day-1 adapters). The other 6 (Shrtfly, ShrinkEarn, Kicia.net, Rinku.pro, Lockr.so, BstShrt) ship in v1.1 via the shared adapter interface.
- **Public flow:** `/r/<slug>` is the landing page. Backend: `/api/v3/r/<slug>/{bootstrap, start, step/[idx], callback, finish}`.
- **Key issuance:** on flow completion, insert a row into the existing `users` table (the `user_key` column). The loader needs zero changes — `users` is the unifying primitive across whitelist + reward keys.
- **Out of scope for v1:** shop webhooks, streaks, time-tier picker, Discord bot commands.

## Critical files in `lua-aegis` to read before starting

- [`models/idx/rewards.models.ts`](../../lua-aegis/models/idx/rewards.models.ts) — TS model surface to preserve.
- [`controller/v3/rewards/v3.rewards.controller.ts`](../../lua-aegis/controller/v3/rewards/v3.rewards.controller.ts) — admin controller stub to extend.
- [`app/(dashboard)/rewards/page.tsx`](../../lua-aegis/app/(dashboard)/rewards/page.tsx) — 1599-line admin UI (already complete).
- [`core/database/dal/users.ts`](../../lua-aegis/core/database/dal/users.ts) — DAL style guide.
- [`middleware.ts`](../../lua-aegis/middleware.ts) — public-path matcher needs `/r/*` and `/api/v3/r/*` added.
