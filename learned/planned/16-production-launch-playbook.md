# 16 — Production launch playbook

Sequential checklist to take the rewards system from "code merged" to "publicly available." Each phase is a **gate** — don't proceed until every checkbox in the current phase is checked.

---

## Phase 0 — Pre-launch (engineering complete)

Everything from [`08-rollout-checklist.md`](./08-rollout-checklist.md) day 1–5 done:
- [ ] All migrations 050–053 applied to production DB (after backup).
- [ ] All DAL files in place.
- [ ] Admin CRUD endpoints working (smoke test in staging).
- [ ] Public flow endpoints working (synthetic flow passes in staging).
- [ ] Provider adapters tested individually with real (test) credentials.
- [ ] Cloudflare Turnstile sitekey + secret in env.
- [ ] IPQualityScore API key in env.
- [ ] `npx tsc --noEmit` clean.
- [ ] `npm run lint` clean.

---

## Phase 1 — Soft launch (internal only, feature-flagged)

### Goal

Run the full flow with real providers + real Cloudflare + real IPQS, but only the lua-aegis dev team can access it. Catch issues before any owner sees them.

### Feature flag

Add `rewards_enabled boolean` column to `accounts` (default `false`):

```sql
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS rewards_enabled boolean NOT NULL DEFAULT false;
```

The admin `/api/v3/rewards/[uuid]` controllers return 404 unless `accounts.rewards_enabled = true`. The public `/r/<slug>` returns 404 unless the reward's owner has `rewards_enabled = true`.

### Checklist

- [ ] `accounts.rewards_enabled = true` only for dev team accounts.
- [ ] Internal team creates 1 reward each, with 2 checkpoints (Linkvertise + Work.ink).
- [ ] Each team member completes the flow end-to-end in their own browser.
- [ ] Each team member intentionally tries to bypass (Tampermonkey, VPN, headless) — verify all caught.
- [ ] Compare actual revenue against `13-revenue-and-economics.md` estimates after 7 days.
- [ ] All synthetic monitoring passing for 7 days straight.
- [ ] Zero unresolved P0/P1 bugs.

### Exit criteria

- [ ] 100 internal flow completions logged (across team).
- [ ] ≥95% completion rate on happy path.
- [ ] Zero security incidents (no successful bypass).
- [ ] Monitoring dashboards functional + alerts wired.
- [ ] Runbook ([`11-failure-modes-and-recovery.md`](./11-failure-modes-and-recovery.md)) tested for at least 2 scenarios (e.g. take Linkvertise down at the firewall, verify graceful degradation).

---

## Phase 2 — Closed beta (10-20 hand-picked owners)

### Goal

Real owners use it with their real audiences (a few hundred to a few thousand visitors). Get UX feedback. Surface ToS confusion. Surface unexpected attack patterns.

### Selection

Pick owners who:
- Have ≥10k monthly visitors (so we get statistically meaningful data).
- Are responsive on Discord (we need feedback).
- Run scripts in non-NSFW domains (provider ToS clean).
- Mix of geographies (so we see CPM variance).

### Checklist

- [ ] Email/Discord-DM each beta owner the **owner ToS** + **rewards admin docs** (`lua-aegis/docs/rewards.md` from phase 1 day 5).
- [ ] Each onboarded individually — walk them through:
  1. Creating their first provider credential.
  2. Creating a reward.
  3. Adding checkpoints.
  4. Activating it.
  5. Sharing the `/r/<slug>` URL with their audience.
- [ ] Set `accounts.rewards_enabled = true` for each.
- [ ] Watch monitoring dashboards intensively for first 24h after each owner activates.
- [ ] Daily check-in: any support tickets? Any unexpected error patterns? Any abuse spikes?
- [ ] After 14 days: run a retrospective. Compile feedback. Fix top 5 UX issues.

### Exit criteria

- [ ] ≥10 owners successfully activated rewards.
- [ ] ≥10,000 completed flows across beta cohort.
- [ ] Aggregate completion rate ≥80%.
- [ ] No security incidents (no widespread bypass).
- [ ] No provider ToS complaints.
- [ ] Owner satisfaction ≥4/5 in a quick survey.
- [ ] Beta-blocking bugs fixed.

---

## Phase 3 — General availability (GA)

### Goal

Open to all owners. lua-aegis publicly markets rewards as a feature.

### Checklist

- [ ] **Backfill the feature flag:** `UPDATE accounts SET rewards_enabled = true;` once we're sure all infra is solid.
- [ ] Marketing announcement (Discord, X, blog).
- [ ] Update `lua-aegis.com/features` to list rewards.
- [ ] Update pricing page if rewards is a paid-tier feature (per file 13).
- [ ] Run `npm run db:backup` immediately before flipping the flag globally.
- [ ] Be ready for support volume spike — at least 2 engineers on-call for the first 72h.

### What we monitor closely week 1 of GA

- Per-hour visitor volume on `/r/*` paths.
- DB connection pool saturation.
- Provider error rates (especially Linkvertise — they sometimes throttle aggressive new traffic).
- IPQS quota burn rate.
- Cloudflare Turnstile quota burn rate.
- Support ticket inflow rate.

### Rollback triggers (any of these)

- Sustained `/callback` p95 > 6s for 30+ min.
- DB write failures > 5% for 10+ min.
- Successful bypass detected affecting >100 unique visitors.
- Provider ToS violation notice received.
- Critical security bug discovered.

### Rollback procedure

1. **Soft rollback (preferred):** `UPDATE accounts SET rewards_enabled = false WHERE rewards_enabled = true;` — turns off the feature for everyone but preserves data.
2. Announce on Discord: "Rewards temporarily disabled for maintenance."
3. Fix root cause in code.
4. Re-deploy.
5. Re-enable in batches (10% of owners → 50% → 100%) over 48h.

**Hard rollback** (only if data corruption): drop the public-flow Next.js routes, leave admin endpoints + DB as-is. Owners still see their data; visitors get 404. Reserve for emergencies.

---

## Phase 4 — Post-launch hardening (weeks 2–4 of GA)

Quality-of-life improvements after GA stabilizes:

- [ ] Implement remaining 6 provider adapters (Shrtfly, ShrinkEarn, Kicia, Rinku, Lockr, BstShrt).
- [ ] Tune IPQS `fraud_score` thresholds based on real abuse patterns.
- [ ] Build the per-owner real-time activity feed (see [`12-monitoring-and-alerting.md`](./12-monitoring-and-alerting.md)).
- [ ] Add the "estimated earnings" calculator to the admin UI.
- [ ] Add provider concentration warning banner.
- [ ] Document support runbook for common owner questions ("why didn't I get paid?" → "check your provider dashboard directly").

---

## Communication plan

### Internal team

- **Beta announcement:** Slack/Discord post → "We're starting rewards beta with @username1, @username2, .... Watch the #rewards-ops channel for monitoring. On-call rotation: ...."
- **GA announcement:** "Rewards GA launching at <date> <time UTC>. Rollback procedure documented at `learned/planned/16-production-launch-playbook.md`."

### Customer (owner) team

- **Pre-beta:** "We're launching a new feature, Rewards, in 2 weeks. You'll be one of the first 20 to try it."
- **Beta start:** Personalized onboarding DM.
- **Mid-beta:** "Quick survey on the Rewards beta."
- **GA:** Public blog post + Discord announcement + Twitter.

### Public

- **GA blog post**: "Introducing Rewards on lua-aegis: monetize your Roblox scripts with built-in ad-locker integration."
- Linkvertise/Work.ink/Lootlabs each get a courtesy DM informing them lua-aegis is now publicly integrating their service.

---

## Incident response

If something goes wrong post-launch:

1. **Acknowledge** in #rewards-ops within 5 min of alert.
2. **Triage** severity (P0 = data loss / security, P1 = outage, P2 = degraded, P3 = cosmetic).
3. **Communicate** to affected owners within 30 min for P0/P1 (Discord announcement + email).
4. **Mitigate** before fixing — turn off the feature for affected owners (or globally) if needed.
5. **Fix** root cause.
6. **Postmortem** within 48h of resolution. Document in `lua-aegis/docs/incidents/<date>.md`.

---

## Success metrics (90 days post-GA)

Definition of "rewards is a success":

- [ ] ≥500 owners using rewards.
- [ ] ≥1M monthly visitors across `/r/*`.
- [ ] Aggregate completion rate ≥80%.
- [ ] Aggregate bypass attempt success rate ≤2% (matches Luarmor's published baseline).
- [ ] Zero unresolved P0/P1 incidents.
- [ ] Net Promoter Score from owners ≥40 (good).
- [ ] Revenue impact: rewards owners on Pro plan retain at ≥20% higher rate than non-rewards Pro users (i.e., the feature is sticky).

If we miss these, evaluate: is the product wrong, or did we ship too early? Adjust.
