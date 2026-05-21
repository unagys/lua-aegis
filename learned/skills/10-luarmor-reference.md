---
title              : Luarmor Ad-System (reference implementation)
url_canonical      : https://docs.luarmor.net/ad-system-rewards
url_anti_bypass    : https://docs.luarmor.net/ad-system-rewards/anti-bypass-policy
docs_login_required: false
doc_quality        : marketing-flavored (no wire specs; product/UX/policy reference only)
last_verified      : 2026-05-13
---

# Luarmor Ad-System — reference implementation

## Summary

Luarmor is the closest functional analogue to our lua-aegis rewards subsystem — a Roblox-script monetization platform whose "ad-locker → key" flow matches ours one-for-one. Their public docs (only **two pages**) intentionally skip wire-level detail and instead explain the **system posture**: how visitors are framed, how owners are guided through provider setup, and — most importantly — how anti-bypass is run as a *combined* technical + behavioral + theatrical operation. The single biggest lesson is that Luarmor leans on operational/policy levers as much as on novel technical defenses: a Discord-OAuth recidivism gate (forces friction onto flagged visitors without blocking outright), public telemetry-as-deterrence ("2,500+ sessions blacklisted Aug 23–31, 1,700+ discord IDs flagged"), and an automated OSINT loop watching public bypass communities for emerging methods. They claim a "~70% decrease in bypass attempts" since deploying these. Their wire-level integration with Linkvertise / Work.ink / Lootlabs is identical to ours (we already captured those contracts in [01-linkvertise.md](./01-linkvertise.md) / [02-workink.md](./02-workink.md) / [03-lootlabs.md](./03-lootlabs.md)); this dossier focuses on everything **above** that protocol layer.

## System architecture (visitor's POV)

Per `/ad-system-rewards`, the visitor's journey:

1. Visitor clicks an `ads.luarmor.net/<slug>` link — the `<slug>` is a **vanity URL** chosen by the script author (e.g. `ads.luarmor.net/kicia-linkvertise`).
2. Lands on Luarmor's hosted UI showing the active checkpoint chain. Verbatim: *"Reward system requires users to go through certain 'checkpoints' to earn the 'reward' which could be a key to your script, or extra time on their already existing keys."*
3. Walks 1–N provider checkpoints. **70-minute SLA** from the first checkpoint to the last — verbatim: *"You have around **70 minutes** to complete a checkpoint. If you don't complete it in time, your progress **will reset** to 0/2."*
4. Between checkpoints, may see a **cooldown button** whose stated purpose is monetization-quality: *"makes sure that link providers will calculate the impressions as more 'authentic' (and more $) rather than spammy."*
5. After the final checkpoint, lands on a "Key generated" page.

Session lifecycle (verbatim):

- *"7–10 days of inactivity"* → session deletes
- *"Link owner edits the target project or wipes sessions"* → session deletes
- Visitor clicks **"Forget Browser"** (if enabled by the owner) → session deletes

Luarmor explicitly warns visitors: *"We recommend **not using a VPN** while on this session, because multiple people might have the same VPN IP at a time."* That's a UX nudge — they don't block VPNs outright, they discourage them via copy.

```
Visitor                ads.luarmor.net               Provider (LV / WI / LL / etc.)
  │                         │                                   │
  │  GET ads.luarmor.net/<slug>                                  │
  ├────────────────────────►│                                    │
  │   "Get key" UI: chain + Get Started button                   │
  │◄────────────────────────┤                                    │
  │                         │                                    │
  │  click Start → 302 to provider URL                           │
  ├────────────────────────────────────────────────────────────►│
  │              (ad watch — bound by 70-min SLA)                │
  │◄────────────────────────────────────────────────────────────┤
  │   302 back to luarmor callback (or postback fires S2S)       │
  │                         │                                    │
  │  (cooldown wait page) → repeat for remaining checkpoints     │
  │                         │                                    │
  │   "Key generated"       │                                    │
  │◄────────────────────────┤                                    │
```

**Compare with lua-aegis:** our flow at [app/r/[slug]/page.tsx](../../lua-aegis/app/r/[slug]/page.tsx) + [v3.rewards_public.controller.ts](../../lua-aegis/controller/v3/rewards/v3.rewards_public.controller.ts) is structurally identical — landing page → /start → /step → /ads/callback or /ads/postback → /finish → key page. The differences are: (a) we don't surface a 70-minute SLA to the visitor, (b) we don't have a cooldown button between checkpoints, (c) we don't expose a "Forget Browser" affordance (it maps to our `allow_forget` setting but the UI plumbing is deferred to v1.1).

## Script-owner UX

Per the "For Script Owners" section: the reward manager dashboard shows quota / limits in the top corners. Per-provider setup tutorials live inline. Verbatim qualifier: *"These guides are **only valid if you are using 'Anti Bypass / Dynamic URL' options**"* — i.e. without anti-bypass enabled, the whole walkthrough doesn't apply.

Owner workflow:

1. Create a checkpoint, pick a provider.
2. Follow the per-provider walkthrough (paste short link + paste API/anti-bypass token).
3. Copy the provider-specific callback URL from the checkpoint edit screen and paste it back into the provider's dashboard as the destination URL (for Linkvertise / Work.ink) **or** as the postback URL (for Lootlabs).
4. Switch the active checkpoint chain when ready.

Vanity slug: the `ads.luarmor.net/<slug>` URL slug is owner-chosen. **Our equivalent is auto-generated** in [v3.rewards_crud.controller.ts:`build_slug()`](../../lua-aegis/controller/v3/rewards/v3.rewards_crud.controller.ts) (appends a random 8-hex suffix). Owners can't currently pick their own slug. Cosmetic gap.

## Provider walkthroughs (as Luarmor presents them)

Short summaries — wire-level detail still lives in our 01–05 dossiers.

### Linkvertise (3 steps, verbatim)

1. Create link on Linkvertise dashboard with any target URL; copy the generated short URL and paste into Luarmor checkpoint field.
2. Enable "Anti Bypassing" in Linkvertise settings to generate an API token; paste token into Luarmor checkpoint field.
3. Get callback URL from checkpoint edit screen, paste it as target URL in Linkvertise, then save changes.

**Matches our 01-linkvertise.md walkthrough exactly.** Confirms our integration approach is canonical.

### Lootlabs (3 steps)

1. Create link on Lootlabs dashboard. Verbatim: *"Luarmor will adjust the target parameter accordingly."*
2. Copy API Key from Lootlabs profile page and paste into Luarmor.
3. *"Enable 'advanced anti bypass'"* and *"paste your postback URL to lootlabs dashboard"* after clicking required buttons.

**Confirms our 03-lootlabs.md finding** that the integration is postback-based. Our new [10-Lootlabs adapter](../../lua-aegis/core/integrations/rewards/providers/lootlabs.ts) + `/ads/postback/<owner_token>` endpoint mirrors Luarmor's design 1:1. The phrase **"Advanced Anti Bypass"** is now the label we use in [edit_checkpoint_modal.tsx](../../lua-aegis/app/(dashboard)/rewards/elements/edit_checkpoint_modal.tsx) — pulled directly from this walkthrough.

### Work.Ink (2 steps)

1. Generate API key from Work.Ink Developer Tools; paste into Luarmor.
2. Create Work.Ink URL with any destination. Verbatim: *"Leave the Short URL field empty. Create the checkpoint and everything will be handled automatically."*

The "leave Short URL empty" hint suggests Luarmor auto-generates Work.Ink links via the SDK (publisher API). Our current implementation requires the owner to paste a pre-created Work.Ink short link in `cp.url` — we don't auto-create. Could be a v1.2 UX improvement.

### ShrtFly / ShrinkEarn (combined, 1 line)

Verbatim: *"Work.Ink, ShrtFly and ShrinkEarn work the same way. You can just repeat the Work.Ink steps above."* Token paths: ShrtFly → publisher/developer-api page; ShrinkEarn → member/tools/api page.

**Confirms our 04 + 05 finding** that these are AdLinkFly-family and effectively trust-based. Luarmor doesn't disclaim them as "unverifiable" in the docs the way our modal does (badge in [edit_checkpoint_modal.tsx](../../lua-aegis/app/(dashboard)/rewards/elements/edit_checkpoint_modal.tsx)). Our explicit "Unverifiable — pays out on trust" badge is **better disclosure** than Luarmor's.

## Anti-bypass policy (the fresh material)

This is the net-new content from `/ad-system-rewards/anti-bypass-policy` not already covered in our 01–09 docs.

### 1. Discord-OAuth recidivism gate

What Luarmor does:

- Flagged visitors are prompted with **"Connect Discord"** before keys issue.
- The OAuth scope is **read-only**: verbatim *"only see your discord ID"* plus derived `identify` data (username, avatar). Explicitly **cannot** access guilds, messages, or modify the profile.
- Not a block — a **friction step**. Verbatim: *"force bypassers to find another aged discord account."*

Triggering conditions (verbatim from the policy doc):

- **Abusive IPs**: *"visitors visiting the site with an abusive IP address (e.g Mullvad, M247 EU, Datacamp, some datacenter ASNs)"*
- **Soft detections**: *"visitor is triggering certain soft detections"*

Stats they publish: *"a very small % of total visitors"* prompted, *"only 10% of regular visitors"* see the prompt. *"Regular users don't have to connect their discord at all"* unless suspicious.

Threat model rationale: ties session identity to a stable Discord account. A bypasser can rotate browsers / VPNs / cookies cheaply, but rotating aged Discord accounts has real cost.

What lua-aegis has today: the `require_dc_oauth2` flag in `reward_settings` ([models/idx/rewards.models.ts](../../lua-aegis/models/idx/rewards.models.ts)). But it's **per-reward always-on or always-off**, not behavioral. We don't have a "this visitor looks suspicious — escalate" mode.

**Gap:** risk-based OAuth trigger. See Recommendations below.

### 2. Telemetry-as-deterrence

What Luarmor does: publishes per-time-window blacklist stats directly in the policy doc. Verbatim numbers:

- *"more than 2500 sessions have been blacklisted and 1700+ discord IDs flagged"* (Aug 23–31 window)
- Bypassed completions: *"less than 2% of the overall Luarmor ad traffic"*
- Result claim: *"~70% decrease in bypass attempts"*
- Premium-userscript detection deployed *"as of August 20th"*, flagged with *"high accuracy"*

Threat model rationale: anti-bypass is partly **theater**. Publishing concrete blacklist counts demoralizes a portion of bypassers and signals "we're paying attention" to the casual edge of the market.

What lua-aegis has today: **zero public telemetry surface.** No /status page, no published stats.

**Gap:** none of this is urgent — we don't have meaningful blacklist numbers yet — but it's a v1.2+ "status page" capability worth tracking.

### 3. Bypass-community OSINT loop

What Luarmor does:

- Verbatim: *"Luarmor **does not** blacklist you for just being in a bypass-related community."*
- BUT: *"automated bots scanning public channels for technical methods"* + *"activity directly related to developing or distributing bypass methods"*
- The focus is on the **content of the activity** (technique sharing), not membership.

Threat model rationale: lead-time on new bypass techniques. By the time a bypass tool ships, Luarmor's already aware of the surface and has likely seeded a soft-signal probe.

What lua-aegis has today: **zero OSINT.** Our threat awareness is whatever the maintainers manually notice.

**Gap:** OSINT is probably a paid-tier / v2 hardening capability — automated Discord bot infrastructure is non-trivial. **The cheap proxy** is a manual quarterly review of the GitHub bypass repos already cited in our per-provider dossiers (the `phiberber/linkvertise-bypass`, `IHaxU/work.ink-bypass`, `kbdevs/lootlabs-antibypass`, etc.). See Recommendations.

## Other distinctive items

Quick list (1 line each):

- **70-minute SLA** from first checkpoint to last. Visitor-facing copy. Resets progress on timeout.
- **Cooldown button** between checkpoints to boost impression authenticity (and CPM). Stated explicitly as a revenue-quality optimization.
- **"Forget Browser" affordance** — owner-toggled. Lets the visitor self-reset their session. Maps to our `allow_forget` setting.
- **Vanity URL slug** chosen by the owner (`ads.luarmor.net/<slug>`). Our slugs are auto-generated.
- **Premium-userscript fingerprinting as a class** — Luarmor detects entire bypass-tool families, not per-script.
- **"Anti Bypass / Dynamic URL"** is Luarmor's umbrella term for the per-provider verification setup. Useful copy reference for our admin UI.
- **No login wall on the docs.** Whole policy is publicly readable — itself a deterrence signal ("here's how we catch you, and you can read about it").

## Gap analysis — Luarmor → lua-aegis

| Luarmor capability                          | lua-aegis state today                                                | Priority      |
|---------------------------------------------|----------------------------------------------------------------------|---------------|
| Discord OAuth recidivism gate (risk-based)  | `require_dc_oauth2` per-reward toggle — no behavioral trigger        | medium        |
| Telemetry-as-deterrence (public stats)      | None                                                                  | low           |
| Bypass-community OSINT loop                 | None — quarterly manual repo review is the cheap proxy               | low           |
| Vanity URL slug picker (owner-chosen)       | Slug auto-generated via [build_slug()](../../lua-aegis/controller/v3/rewards/v3.rewards_crud.controller.ts) | low (cosmetic) |
| 70-minute completion SLA (visitor-facing)   | We have `cooldown` + abandonment fields, but no visitor SLA copy     | resolved-differently |
| Cooldown button between checkpoints          | None — we have `cooldown` between FLOWS, not between checkpoints     | medium (revenue) |
| Premium-userscript class fingerprinting     | Deferred per [/learned/planned/06-anti-bypass.md](../planned/06-anti-bypass.md) | tracked |
| Auto-create provider links via SDK          | None — owner pastes pre-created short links                          | low (UX nice-to-have) |
| Public-facing "Forget Browser" affordance   | `allow_forget` setting exists, UI not wired                          | low           |
| "Advanced Anti Bypass" UI label             | ✓ now matches (per the May-2026 modal cleanup)                       | done          |

## Recommendations (v1.2+)

Each bullet is concrete enough to become a ticket:

- **Risk-based Discord OAuth trigger.** When [/learned/planned/06-anti-bypass.md](../planned/06-anti-bypass.md)'s soft-signal score aggregator ships (v1.1), wire a threshold (~0.6) to prompt Discord OAuth before `/finish` instead of an outright block. Touches [v3.rewards_public.controller.ts](../../lua-aegis/controller/v3/rewards/v3.rewards_public.controller.ts) (`handle_finish` adds an `oauth_required` branch) + a new modal in [app/r/[slug]/page.tsx](../../lua-aegis/app/r/[slug]/page.tsx).
- **Inter-checkpoint cooldown.** Add a 20–60s cooldown timer between completing checkpoint N and proceeding to N+1 — Luarmor states this directly improves impression CPM. Touches [v3.rewards_public.controller.ts](../../lua-aegis/controller/v3/rewards/v3.rewards_public.controller.ts) `handle_callback_opaque` (delay the next-step redirect) + visitor page UI ([app/r/[slug]/page.tsx](../../lua-aegis/app/r/[slug]/page.tsx)).
- **Visitor SLA copy.** Surface the per-checkpoint timeout (e.g. "complete within 30 minutes or progress resets") in the landing page UI. Touches [app/r/[slug]/page.tsx](../../lua-aegis/app/r/[slug]/page.tsx) only.
- **Manual quarterly OSINT sweep.** Cheapest version of Luarmor's bypass-community monitoring. Re-fetch the GitHub bypass repos cited in our per-provider skill docs every 90 days; record findings in `/learned/skills/quarterly-bypass-review-YYYY-QN.md`. Make the next one `quarterly-bypass-review-2026-Q3.md`.
- **Owner-chosen vanity slug.** Add a "slug" input field to the Create Reward modal in [app/(dashboard)/rewards/page.tsx](../../lua-aegis/app/(dashboard)/rewards/page.tsx); add slug-uniqueness validation in [v3.rewards_crud.controller.ts](../../lua-aegis/controller/v3/rewards/v3.rewards_crud.controller.ts). Existing `slug UNIQUE` index already enforces it at the DB level.
- **Public status page (low priority).** /status that surfaces aggregate `reward_clicks.status='blocked'` count over the last 7d. Only ship after we have real numbers worth showing. Touches [app/(marketing)](../../lua-aegis/app/(marketing)/) or a new top-level route.
- **Improve `allow_forget` UX.** Wire the existing setting to a "Forget this session" button on the landing page. Touches [app/r/[slug]/page.tsx](../../lua-aegis/app/r/[slug]/page.tsx) + a new endpoint that clears the `__aegis_rwd_ct_<slug>` cookie + marks the click row as forgotten.
- **Auto-create Work.Ink + Lootlabs links via SDK.** Instead of requiring the owner to pre-create the provider's short link, our admin POST `/checkpoints` could call the provider's link-creation API. Bigger lift — defer until v1.2.
- **Adopt Luarmor's "Anti Bypass / Dynamic URL" umbrella copy** in the admin modal helper text so owners familiar with Luarmor recognize the concept. Touches [edit_checkpoint_modal.tsx](../../lua-aegis/app/(dashboard)/rewards/elements/edit_checkpoint_modal.tsx) only — a wording change.

## Sources

- [docs.luarmor.net/ad-system-rewards](https://docs.luarmor.net/ad-system-rewards) (root)
- [docs.luarmor.net/ad-system-rewards/anti-bypass-policy](https://docs.luarmor.net/ad-system-rewards/anti-bypass-policy)
- Cross-references in our own dossiers: [01-linkvertise.md](./01-linkvertise.md), [02-workink.md](./02-workink.md), [03-lootlabs.md](./03-lootlabs.md), [04-shrtfly.md](./04-shrtfly.md), [05-shrinkearn.md](./05-shrinkearn.md), [06-kicia.md](./06-kicia.md) (which itself documents Luarmor's `ads.luarmor.net/kicia-*` vanity-slug usage)
- [/learned/planned/06-anti-bypass.md](../planned/06-anti-bypass.md) — our internal anti-bypass spec; the risk-based OAuth recommendation builds on its score aggregator.

## Open questions

- **Does Luarmor publish payout-economics anywhere we missed?** Docs reference *"Linkvertise = one of the high CPM providers"* and *"Lootlabs pays slightly more"* but never quote numbers. [/learned/planned/13-revenue-and-economics.md](../planned/13-revenue-and-economics.md) relies on per-provider CPM tables, not Luarmor-aggregated stats.
- **Is the Discord OAuth gate triggered only on flagged sessions, or always-on for new accounts under any tier?** Docs are ambiguous — "if you are using the ad system, it is possible that some users might get prompted" leaves the trigger condition fuzzy. Would need an actual Luarmor account + a known-flagged IP to test.
- **Where does Luarmor surface the 70-minute SLA to the visitor — countdown timer or silent timeout?** Docs only state the rule, not the UI affordance. Worth checking visually before we copy the pattern.
- **Does the cooldown-button length vary by provider, or is it a fixed value?** Affects whether our equivalent should be a per-reward setting.
- **What's Luarmor's policy on Mullvad / M247 / Datacamp IP blocking — block outright or just escalate to OAuth?** Docs say "abusive IPs" trigger OAuth, but don't clarify whether the same IPs are also hard-blocked at the IPQS layer.
- **Are the "soft detections" Luarmor mentions documented anywhere, or kept opaque on purpose?** Almost certainly opaque (operational security), but worth a final sweep.
