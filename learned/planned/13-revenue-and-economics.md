# 13 — Revenue & economics

How money actually flows. When the system makes a profit vs runs at a loss. Owner-facing expectations.

---

## Money flow

```
                    ad impressions watched
script user (visitor) ──────────────────────►  ad provider (Linkvertise/Work.ink/Lootlabs)
                                                          │
                                                  pays publisher
                                                  (80–100% rev share)
                                                          │
                                                          ▼
                                                  script owner's
                                                  provider account
```

**Critical:** lua-aegis itself doesn't earn ad revenue. The script owner's provider account is paid directly by Linkvertise/Work.ink/Lootlabs. lua-aegis can monetize separately via subscription tiers / premium features (already exists in `accounts.plan`).

**Owners pay lua-aegis** for the platform; **providers pay owners** for the ad views.

---

## Realistic CPM expectations (2025 data)

Per [file 10](./10-provider-deep-dive.md), expected CPM by provider × geography:

| Geography | Linkvertise | Work.ink | Lootlabs (Tier 4) |
|---|---|---|---|
| US / AU / CA / UK / DE | $10–$20 | **$15–$25** | $15–$25 |
| Western Europe | $5–$10 | $10–$15 | $10–$15 |
| Eastern Europe / LatAm | $2–$5 | $5–$10 | $5–$10 |
| SE Asia / Africa / ME | $0.50–$2 | $1–$5 | $2–$5 |

**Take-home for the owner** (after provider's cut):

| Provider | Rev share to publisher |
|---|---|
| Linkvertise | ~70–80% (not publicly disclosed exactly) |
| Work.ink | "Industry-leading rates" (~80%) |
| Lootlabs | **80% explicit** |

So if Work.ink CPM = $20, owner pockets ~$16 per 1000 ad impressions.

---

## Multi-checkpoint flows: revenue stacking

A 3-checkpoint chain shows **3 ads** to the same visitor. Each ad pays separately. Theoretical owner revenue per completed flow = **3× single-checkpoint revenue**.

Reality is less rosy:
- Drop-off: 95% complete step 1, 90% complete step 2, 85% complete step 3 (file 12 funnel). So effective revenue = `(start_count × 0.85)` × `3 × avg_CPM / 1000`.
- Lower-tier providers chained after Linkvertise often pay much less.
- Some providers have per-user-per-day caps (Linkvertise's 3-sessions-per-day) — exceeding them means impressions still happen but pay $0.

### Worked example

Reward with **2 checkpoints** (Linkvertise + Work.ink), audience 70% US/UK + 30% rest.

```
1000 visitors start
× 0.95 (step 1 completion) = 950 watched Linkvertise ad
× 0.95 (step 2 completion) = 902 watched Work.ink ad
Linkvertise revenue: 950 / 1000 × $15 CPM × 0.75 take = $10.69 / 1000 starts
Work.ink revenue   : 902 / 1000 × $20 CPM × 0.80 take = $14.43 / 1000 starts
                                                       = $25.12 / 1000 starts total
```

So **per 1000 visitors** the owner earns ~$25. To make $1000/month, they need ~40k visitors/month. For a popular Roblox script that's realistic.

---

## Cost side (lua-aegis platform costs)

What we (lua-aegis) pay to run this:

### Cloudflare Turnstile
- **Free** up to **1M requests/month**. Above that: contact CF for enterprise pricing.
- 1M = 1000 rewards × 1000 visitors each = enough for the free tier well into mid-traction.

### IPQualityScore
- Free: 5000 requests/month
- Pro: $0–$x per 1000 lookups depending on volume (their docs are pricing-on-request)
- **Best practice**: cache results per (ip, 1h-bucket) in Redis → reduce lookups 10–100×.
- Budget: at 1M visitors/month with 10× cache amplification → 100k lookups → likely **~$50–$100/month** at IPQS's mid-tier.

### FingerprintJS Pro (optional)
- Free: 20k identifications/month (Pro Free tier)
- Paid: starts at ~$80/month for 100k
- At scale (1M visitors): $500+/month. Maybe defer to v1.2 unless `block_incognito` ROI is proven.

### Postgres (Supabase)
- Existing — adds ~3 tables. Marginal cost.
- `reward_clicks` is the big growth table. At 1M visitors/month → 12M rows/year. PG handles this fine; pagination on the dashboard is what matters.

### Compute (Vercel / Railway hosting)
- Existing — already deploying lua-aegis. Adds ~10 endpoints. Marginal.
- Watch: the `/callback` endpoint must hit Linkvertise's API. At sustained 50 req/s outbound, may hit egress bandwidth tier on some hosts.

**Total fixed cost** to run rewards on top of existing lua-aegis infra: **~$50–$200/month for first 100k visitors/month**. Scales sub-linearly.

---

## How lua-aegis itself monetizes

We're not in the ad-revenue chain. Owners pay us via subscription. Existing tiers in `accounts.plan`:

| Plan | Should rewards limits be... |
|---|---|
| Free | 1 reward, max 2 checkpoints, max 100 keys/day cap |
| Starter | 3 rewards, max 5 checkpoints, max 1000 keys/day |
| Pro | Unlimited rewards/checkpoints, unlimited keys |
| Enterprise | Custom (e.g. own subdomain for `/r/<slug>`, white-label) |

This is the **primary monetization lever**: rewards is a feature on a paid plan. Enforce these limits in the `/rewards` admin CRUD.

---

## Owner-facing earnings forecast (in the dashboard)

Surface this calculator in the reward edit modal:

```
Estimated monthly earnings (Linkvertise + Work.ink chain):
  Geography mix: ████████░░ 80% US/EU, 20% other
  Expected CPM:  $18  (weighted avg)
  Expected completion rate: 85%

  At 10,000 monthly visitors → ~$153
  At 50,000 monthly visitors → ~$765
  At 100,000 monthly visitors → ~$1,530

  Note: these are estimates. Real earnings depend on impression quality,
  ad-block prevalence, and provider auditing. Check your provider dashboards
  for actuals.
```

Helps owners set expectations + reduces support tickets ("why did I only make $10?").

---

## When rewards is NOT profitable for the owner

Don't ship if:
- Audience is < 10k visitors/month (revenue too small to bother).
- Audience is 90%+ from low-CPM countries (SE Asia/Africa) — owner makes <$1 per 1000.
- Owner already has paid traffic that converts at higher rates (e.g. Patreon, direct sales).

Recommend in the admin UI: "Rewards work best with 10k+ monthly visitors from Western markets. Below that, consider Premium-only (Discord whitelist) instead."

---

## Provider concentration risk

Don't recommend ALL traffic go through a single provider. If Linkvertise terminates an owner's account (happens), all their reward flows die at once. Recommend **at least 2 providers** in the chain for diversification.

UI nudge: when owner builds a 3-checkpoint chain with all Linkvertise → show banner "All checkpoints use Linkvertise — consider adding Work.ink or Lootlabs as backup."

---

## Refund / chargeback handling

Providers occasionally claw back revenue for "invalid traffic" (bot impressions). Owners might call our support saying "Linkvertise revoked $200 of my earnings — what do I do?" Truthful answer: it's between them and Linkvertise. We're not in the dispute chain.

Document this clearly in the owner onboarding: "lua-aegis provides the key-system infrastructure. Ad revenue is paid directly by the provider; disputes are between you and them."
