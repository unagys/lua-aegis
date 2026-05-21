---
title         : Provider deep-dive index
purpose       : Classify all 9 ad-locker providers by integration model + flag UI gaps
last_verified : 2026-05-13
---

# /learned/skills/ — Provider deep-dive index

This directory holds one research dossier per provider in our `PROVIDER_ADAPTERS` registry. Read this index first; it gives the headline classification + the gaps in our current UI assumption ("every provider uses callback-hash with a return URL").

## Files

| # | File | Verdict |
|---|------|---------|
| 01 | [linkvertise.md](./01-linkvertise.md) | callback-hash, adapter mostly correct (2 small fixes) |
| 02 | [workink.md](./02-workink.md) | callback-hash, adapter mostly correct (3 small fixes) |
| 03 | [lootlabs.md](./03-lootlabs.md) | **postback-url** — different model entirely; current adapter is wrong |
| 04 | [shrtfly.md](./04-shrtfly.md) | no-verify (AdLinkFly clone); adapter cannot exist without trust |
| 05 | [shrinkearn.md](./05-shrinkearn.md) | no-verify (AdLinkFly clone); same as Shrtfly |
| 06 | [kicia.md](./06-kicia.md) | **not-a-provider** — remove from registry |
| 07 | [rinku.md](./07-rinku.md) | no-verify; same as Shrtfly/ShrinkEarn |
| 08 | [lockr.md](./08-lockr.md) | callback-hash (presumed) — needs publisher signup to confirm |
| 09 | [bstshrt.md](./09-bstshrt.md) | unknown — real service, no public API docs |

### Reference implementations

These are not providers in our registry — they're complete systems we benchmark against.

| #  | File                                              | Reference target | Why it's here                                            |
|----|---------------------------------------------------|------------------|----------------------------------------------------------|
| 10 | [luarmor-reference.md](./10-luarmor-reference.md) | Luarmor          | Closest competitor — drives our anti-bypass policy posture, vanity-slug + inter-checkpoint-cooldown UX gaps, risk-based Discord OAuth idea. |

## Classification table

| Provider     | Integration model | Needs callback URL | Verify endpoint                                    | Adapter status                  |
|--------------|-------------------|--------------------|----------------------------------------------------|---------------------------------|
| Linkvertise  | `callback-hash`   | yes                | `POST publisher.linkvertise.com/api/v1/anti_bypassing` | **implemented** (2 fixes needed) |
| Work.ink     | `callback-hash`   | yes                | `GET work.ink/_api/v2/token/isValid/<uuid>`        | **implemented** (3 fixes needed) |
| Lootlabs     | **`postback-url`**| **no**             | none — Lootlabs S2S-fires to our endpoint          | partial (length-check only — wrong) |
| Shrtfly      | `no-verify`       | no                 | none (AdLinkFly: no verify endpoint exists)        | stub — keep stubbed             |
| ShrinkEarn   | `no-verify`       | no                 | none (AdLinkFly: no verify endpoint exists)        | stub — keep stubbed             |
| **Kicia.net**| **`not-a-provider`** | n/a             | n/a (it's a script hub, not an ad-locker)          | stub — **REMOVE FROM REGISTRY** |
| Rinku.pro    | `no-verify`       | unknown            | none documented (client-side trust)                | stub — keep stubbed             |
| Lockr.so     | `callback-hash` (presumed) | yes (presumed) | `api.lockr.so/v1/verify` (PRESUMED, unverified) | stub — implement once we sign up |
| BstShrt      | `unknown`         | unknown            | unknown (real service, no public docs)             | stub — implement only on owner request |

## The headline finding

**Our current UI assumes every provider uses callback-hash with a return URL.** That assumption is wrong for **5 of the 9 providers** in the registry:

- **Lootlabs** uses a server-to-server **postback** (Lootlabs HTTP-GETs *us* when a click completes). The owner pastes our postback URL into Lootlabs's "Advanced tab" — **once per account**, not per-checkpoint. There is no per-checkpoint return URL to paste back into Lootlabs. The modal's "Copy this callback URL into the provider's dashboard" panel is misleading for Lootlabs owners.
- **Shrtfly / ShrinkEarn / Rinku.pro** have no verify endpoint at all. They're AdLinkFly-style shorteners (or in Rinku's case, a custom variant with client-side anti-bypass only). Even with our callback URL pasted as the destination, there is nothing for our backend to call to confirm the click happened. The modal's callback URL panel is *technically* shown to these providers as the AdLinkFly "destination URL" — but it's not a verify URL, it's just where the user ends up after the ad. The "Anti-Bypass" toggle in our modal is meaningless for these providers because there's no anti-bypass API.
- **Kicia.net** is not actually a provider. It's a Roblox script hub that consumes Linkvertise/Lootlabs via Luarmor. It should not be in the registry at all.

## Modal UI implications

The new [edit_checkpoint_modal.tsx](../../lua-aegis/app/(dashboard)/rewards/elements/edit_checkpoint_modal.tsx) currently shows a per-provider "Anti-Bypass" section with a token input + callback URL for Linkvertise / Work.ink / Lootlabs. The other 6 providers fall through to a generic "Anti-bypass verification" toggle. Required changes based on this research:

| Provider     | Current UI               | Should be                                                |
|--------------|--------------------------|----------------------------------------------------------|
| Linkvertise  | Anti-Bypass token + callback URL | ✓ correct                                        |
| Work.ink     | Anti-Bypass API key + callback URL | ✓ correct                                      |
| Lootlabs     | Anti-Bypass token + callback URL | **wrong** — hide callback URL panel, replace with **Postback URL** panel pointing at `/api/v3/r/postback/lootlabs/<account_id>` (new endpoint we'd have to add) |
| Shrtfly      | generic toggle           | replace with **"Unverifiable — trust-only"** badge; hide token field |
| ShrinkEarn   | generic toggle           | same as Shrtfly                                          |
| Rinku.pro    | generic toggle           | same as Shrtfly                                          |
| Kicia.net    | generic toggle           | **remove from provider dropdown entirely**               |
| Lockr.so     | generic toggle           | add a "Linkvertise-style" anti-bypass section with API key field + **"Experimental"** badge + callback URL panel |
| BstShrt      | generic toggle           | keep generic toggle + **"Experimental"** badge, hide callback URL panel until wire format is confirmed |

The `__provider_token_copy` map in [edit_checkpoint_modal.tsx](../../lua-aegis/app/(dashboard)/rewards/elements/edit_checkpoint_modal.tsx) is the right place to add per-provider copy for Lockr.so, BstShrt, and the "Unverifiable" badge for Shrtfly / ShrinkEarn / Rinku.pro. The callback URL panel and the postback URL panel should be conditional on `needs_callback_url` (yes / no / postback).

## Suggested implementation priority for the 6 stubs

Ranked by *(realistic adapter feasibility × revenue potential)* using economics from [/learned/planned/10-provider-deep-dive.md](../planned/10-provider-deep-dive.md):

1. **Kicia.net** — *remove*. Not a provider. (Negative priority.)
2. **Lockr.so** — *highest priority of remaining stubs.* Real ad-locker with a REST API and a Linkvertise-style verify endpoint. Crypto / fiat payouts, dual-revenue (tasks + Premium). Blocker: need to sign up and capture the actual wire format. Once captured, the adapter is a 30-line file. Doc 10's economics rate it 6mo-wait but the technical path is the cleanest.
3. **BstShrt** — *moderate priority, owner-driven.* Real social-unlock locker with unique payout options (USDT, Discord Nitro, Claude Pro credits). Blocker: no public API docs at all. Only worth implementing when a specific owner asks for it and is willing to share their dashboard's API tab.
4. **ShrinkEarn / Shrtfly** — *lower priority.* AdLinkFly clones with no verify endpoint. An adapter is structurally weak (trust-based). Useful only for owners with small audiences who want to monetize but don't care about bypass-resistance. Recommend shipping with a prominent "Unverifiable" badge in the admin UI.
5. **Rinku.pro** — *lowest priority.* Newest, weakest verification model, supported by every bypasser. Match doc 10's recommendation: wait 6 months.

## Reusable references

- [/learned/04-providers-integration.md](../04-providers-integration.md) — wire formats for Linkvertise / Work.ink / Lootlabs (verbatim from official docs). Cite from real-provider dossiers.
- [/learned/planned/10-provider-deep-dive.md](../planned/10-provider-deep-dive.md) — CPM economics, payout schedules, edge cases per provider. Cite from priority ranking + open questions.
- [/learned/planned/05-provider-adapters.md](../planned/05-provider-adapters.md) — current adapter interface contract. Cite from "Suggested adapter shape" sections.
- Current adapter files at [lua-aegis/core/integrations/rewards/providers/](../../lua-aegis/core/integrations/rewards/providers/) — cited inline in each "Our adapter — current state" section.

## How to add a new provider dossier

When a new ad-locker becomes relevant:

1. Create `0N-<provider>.md` with the same frontmatter keys (`provider`, `integration_model`, `verify_method`, `needs_callback_url`, `docs_login_required`, `last_verified`).
2. Follow the template in any existing dossier (Linkvertise is the most complete).
3. Add a row to the classification table above.
4. Update the "Modal UI implications" table if the new provider doesn't fit the existing UI assumptions.
5. Update the implementation-priority list if it ships an adapter.

## Definitions

- **`callback-hash`** — provider redirects user to publisher's destination URL with a single-use hash/token in the query string. Publisher's backend POSTs the hash + an account-level API key to the provider's verify endpoint, which returns true/false. Examples: Linkvertise, Work.ink, presumed Lockr.so.
- **`postback-url`** — provider HTTP-GETs the publisher's preconfigured postback URL when a click completes, with `click_id` / `ip` / `unique_id` parameters. Publisher's backend stores the postback row, then the user's return-redirect to `/callback` looks up the postback row by `click_id`. Examples: Lootlabs.
- **`no-verify`** — no server-side verification mechanism exists. The provider relies entirely on client-side anti-bypass (CAPTCHA, focus checks, timers). Publisher must trust that the user actually completed the ad page. Examples: Shrtfly, ShrinkEarn, Rinku.pro, all AdLinkFly clones.
- **`not-a-provider`** — registry entry mistakenly added; the named entity is a downstream consumer of other providers, not a provider itself. Example: Kicia.net.
- **`unknown`** — real service but no public technical documentation; cannot classify without signing up. Example: BstShrt.
