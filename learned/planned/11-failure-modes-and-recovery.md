# 11 — Failure modes & recovery

What breaks in production. How we detect it. How we fix it.

Use this file as the **on-call runbook**.

---

## 1. Provider's verify endpoint is down

**Symptoms:**
- `/callback` returns 503 to user.
- Sudden spike in `reward_clicks.status='in_progress'` rows stuck at step N.
- Drop in completion rate (analytics).

**Detection:**
- Alert: `error_rate{adapter="linkvertise|workink|lootlabs", status="provider_unavailable"} > 5/min` for 5 min.
- Manual: `curl publisher.linkvertise.com/api/v1/anti_bypassing` returns non-200.

**Recovery:**
1. **Don't mark clicks as blocked** — these are infra failures, not user fault. Adapter catches 5xx and returns to caller as `provider_unavailable`.
2. UI displays "Provider is having issues — try again in 30s."
3. Owner-facing dashboard: surface a yellow banner "Linkvertise is currently unavailable; X% of attempts failing."
4. Once provider is back, in-progress clicks can complete via user-driven retry (re-click "Continue" on the landing page).
5. If outage > 1h: open Linkvertise/Work.ink/Lootlabs support ticket.

**Auto-recovery:**
- After 30 min, cron sweeps stuck `in_progress` clicks → mark as `abandoned`. Users have to start over.

---

## 2. IPQS quota exhausted

**Symptoms:**
- `/start` returns 503 or unexpected behavior.
- IPQS returns 429 or `{ "success": false, "message": "Quota exceeded" }`.

**Detection:**
- Alert: `ipqs_429_count > 10/hour`.
- IPQS dashboard shows credits remaining at 0.

**Recovery:**
1. **Fail open, not closed.** If IPQS is unreachable: treat as `vpn_score=null`, do NOT block.
2. Why: better to let a few VPN users through than block everyone.
3. Add `IPQS_FAIL_OPEN=true` env flag controlled by code, default true.
4. Upgrade IPQS plan immediately (their dashboard supports instant upgrade).
5. Rate-limit our IPQS calls: cache results per (ip, 1h-bucket) to reduce calls. A given IP rarely changes its VPN status.

**Long-term:**
- Implement a Redis-backed IPQS result cache with 1h TTL.
- Set a monthly burn-rate alert ("at this pace, we'll exhaust quota by day 22").

---

## 3. Cloudflare Turnstile siteverify is slow/broken

**Symptoms:**
- `/start` p95 latency creeps from <500ms to 2s+.
- Users complain "stuck on loading."

**Detection:**
- SLO violation: p95 latency on `/start` > 1s for 5 min.

**Recovery:**
1. Add a 3-second timeout on the siteverify call.
2. On timeout: log `turnstile_timeout` event, accept the click anyway (fail-open for availability). Set `reward_clicks.turnstile_ok=null`.
3. If sustained: consider switching to **hCaptcha** as fallback (similar API).

**Long-term:**
- Verify the token via Cloudflare's `siteverify` only once per click — don't re-verify on `/callback`. The token is single-use anyway (Turnstile enforces).

---

## 4. Linkvertise's anti-bypass token gets rotated by owner without updating our config

**Symptoms:**
- All Linkvertise verifies return `"Invalid token."`.
- 100% failure rate on that owner's Linkvertise checkpoints.

**Detection:**
- Per-owner per-provider failure-rate metric: `verify_fail_rate{owner_id="...", provider="linkvertise"} > 0.95` for 10 min.

**Recovery:**
1. Notify owner via email/Discord webhook: "Your Linkvertise anti-bypass token appears invalid — please re-paste from your Linkvertise dashboard."
2. Owner updates `reward_provider_credentials.config.anti_bypass_token` via admin UI.
3. Verifies start working immediately (next click).

**Prevention:**
- On credential save, do a **test call** to the provider's verify endpoint with a known-invalid hash → if response is `"Invalid token."`, reject the save with a clear error. If response is `FALSE`, accept (means token is good, just hash didn't exist).

---

## 5. Owner deletes a provider credential that's still referenced by an active checkpoint

**Prevention** (NOT recovery):
- Admin DELETE on `/credentials/[id]` returns 409 if any `reward_checkpoints.credential_id = $id`.
- Owner must either delete the checkpoint first OR reassign it to another credential.

**If it somehow happens** (manual DB intervention, etc.):
- Adapter receives `config = null` → returns `false` from `verify_completion` → click status='blocked'.
- Detect via metric: `verify_fail_rate{reason="null_config"} > 0`.
- Manual fix: re-create credential, link checkpoint to it.

---

## 6. Database write failure on `/finish` (key minting)

**Symptoms:**
- User completed all checkpoints but didn't receive a key.
- `/finish` returns 500.

**Detection:**
- Alert: `finish_500_count > 3/min` for 5 min.
- Per-user complaint in support.

**Recovery:**
1. `/finish` is idempotent: same `click_token` retries return the same key. Tell user to refresh `/r/<slug>/done?ct=...` — should retry the POST.
2. If sustained: DB issue. Check Supabase status page.
3. **Customer-friendly recovery**: support team has admin endpoint `POST /api/v3/rewards/[uuid]/[reward_id]/issue-key-for-click?click_id=...` that bypasses `/finish` to mint a key based on existing completions. Use sparingly to avoid abuse.

**Prevention:**
- Wrap `INSERT users` + `UPDATE reward_clicks SET status='completed'` in a single transaction. If either fails, both roll back.
- If `users.user_key` UNIQUE collision (extremely rare with 32-char keys): retry with a new random key (1-shot).

---

## 7. Linkvertise/Work.ink/Lootlabs ToS violation → account terminated

**Symptoms:**
- 100% of verifies suddenly fail with `"Invalid token."` even though config is correct.
- Owner can't log into Linkvertise dashboard.
- Email from provider's compliance team.

**Detection:**
- Same as #4 (100% verify failure rate), but credential test calls also fail.

**Recovery:**
1. Owner contacts provider support to dispute (usually rejected).
2. Owner switches to a fallback provider — UI should support "swap provider" on existing checkpoints without losing analytics.
3. Update affected `reward_checkpoints.provider` and `credential_id` → new provider's adapter takes over.

**Prevention:**
- Surface provider ToS to owners in the admin UI when they add a provider credential.
- Don't host content that obviously violates ToS (NSFW, pirated software, etc.). lua-aegis itself doesn't host the script content — but the rewards link's destination is OUR site, and providers may audit what's behind their links.

---

## 8. Race condition: "Switch reward" violates the one-active-per-project constraint

**Symptoms:**
- Owner sees both rewards as "active" briefly, OR the activate POST returns 500 with `unique violation`.

**Detection:**
- Server log: `unique_violation on rewards_one_active_per_project`.

**Recovery:**
1. The `/activate` endpoint MUST be a single transaction (`UPDATE all SET active=false WHERE project_id=X; UPDATE this SET active=true WHERE id=Y`). If implemented correctly, this can never happen.
2. If it does happen: it's a code bug. Fix the controller transaction.

**Prevention:**
- Unit test: simulate two concurrent `/activate` calls on the same project → exactly one wins, the other gets retry-able error.

---

## 9. Cooldown rate-limit confusion (user runs out of patience)

**Symptoms:**
- Users on Discord complaining "I waited 1 hour, still says cooldown!"

**Detection:**
- Support ticket volume spike. Discord channel complaints.

**Recovery:**
1. UI shows EXACT remaining time (e.g. "Try again in 14m 23s") with live countdown.
2. UI explains WHY ("To prevent abuse, you can claim one key per hour").
3. Owner can manually bypass: admin endpoint `POST /api/v3/rewards/[uuid]/[reward_id]/blacklist/by-discord?discord_id=...&action=clear-cooldown`.

**Prevention:**
- Make cooldown reasonable. 1 hour = good default. 24 hours = user-hostile and drives bypass attempts.

---

## 10. FingerprintJS Pro quota exhausted (if we ever buy it)

**Symptoms:**
- `/start` rejects with "fingerprint_quota_exceeded" reason.

**Detection:**
- Alert on FingerprintJS Pro dashboard quota.

**Recovery:**
- Same as IPQS — fail open. Accept clicks without `visitor_id` for the rest of the month. Disable `fingerprinting` enforcement temporarily.
- Email owners: "FingerprintJS quota exhausted — incognito/duplicate detection temporarily disabled."

---

## 11. Discord OAuth callback URL mismatch

**Symptoms:**
- All Discord OAuth attempts fail with "redirect_uri_mismatch" error.

**Detection:**
- Server log: Discord OAuth callback returning 400.
- Per-reward analytics: `oauth_failure` reason rate.

**Recovery:**
1. Verify `DISCORD_OAUTH_REDIRECT_URI` env matches the Discord application's OAuth2 redirect URI exactly (including trailing slash).
2. Update one or the other to match.

**Prevention:**
- Document the exact URL in `docs/discord-oauth-setup.md`.

---

## 12. Massive bypass tool wave (organized attack on a specific reward)

**Symptoms:**
- 1000s of `reward_clicks.status='blocked'` in short window.
- All from similar ASN / user-agent.

**Detection:**
- Alert: `blocked_rate{reward_id="..."} > 100/min` for 5 min.

**Recovery:**
1. Identify common ASN/visitor_id pattern. Add to `reward_blacklist` (kind='asn' or 'visitor').
2. Tighten that reward's settings: turn on `require_dc_oauth2`, raise `cooldown_s`, drop `max_keys_per_day`.
3. If it's a known bypass-service ASN: add to global blacklist (covers all rewards).

**Prevention:**
- Maintain `core/security/known_bypass_services.ts` with a list of ASNs operated by public bypass services (BL Key Bypass, bypass.tools, etc.). Auto-apply at start gate before IPQS check.

---

## Common alert thresholds (summary)

| Metric | Warn | Critical | Action |
|---|---|---|---|
| `/start` p95 latency | > 1s | > 3s | Investigate Turnstile / IPQS / DB |
| `/callback` p95 latency | > 3s | > 6s | **Pages on-call** — Linkvertise's 10s window is at risk |
| Verify error rate per provider | > 10% | > 30% | Provider down or credential rotated |
| `reward_clicks` blocked rate (sustained) | > 20% | > 40% | Possible attack |
| `reward_clicks` abandoned rate | > 60% | > 80% | UX problem — investigate landing page |
| `/finish` 5xx rate | > 1% | > 5% | DB issue |
| IPQS quota burn rate | > 80% by mid-month | > 95% | Upgrade plan |
| Turnstile quota burn rate | > 80% by mid-month | > 95% | Upgrade plan (free tier = 1M/mo) |
