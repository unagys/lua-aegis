# `/learned/` — jnkie.com / rewards-backend research

Deep research deliverable for the `lua-aegis` rewards / ad-locker subsystem. Twelve files, written so a developer starting at 9am tomorrow can open file 10 (the roadmap) and begin implementing with no further research.

## Files in reading order

| # | File | Purpose |
|---|---|---|
| 01 | [`01-jnkie-overview.md`](./01-jnkie-overview.md) | What JUNKIE is, who it serves, the 3-party value chain script-owner ↔ script-user ↔ ad-provider. |
| 02 | [`02-data-model.md`](./02-data-model.md) | Full verbatim dump of JUNKIE's REST data models (Service / Provider / Integration / Key / HwidBan / LiveSession). |
| 03 | [`03-roblox-sdk-flow.md`](./03-roblox-sdk-flow.md) | External Loader vs Inline UI vs Keyless vs Premium-Only. Lua code samples. `JD_*` runtime globals. End-to-end flow. |
| 04 | [`04-providers-integration.md`](./04-providers-integration.md) | **Linkvertise anti-bypass (verbatim from PDF)**, Work.ink token API, Lootlabs encrypted URL + content locker. Verifier patterns. |
| 05 | [`05-anti-bypass.md`](./05-anti-bypass.md) | Cloudflare Turnstile, FingerprintJS, IPQS proxy/VPN detection, Luarmor's bypass-policy lessons, Discord OAuth2 gating. |
| 06 | [`06-shop-webhooks-hmac.md`](./06-shop-webhooks-hmac.md) | HMAC-SHA256 webhook scheme, header conventions, custom-condition DSL (dot-path fields + AND/OR groups). |
| 07 | [`07-rest-api-reference.md`](./07-rest-api-reference.md) | Full endpoint catalog per resource (services / providers / integrations / keys / hwid-bans / live-users). |
| 08 | [`08-discord-bot.md`](./08-discord-bot.md) | Discord bot command surface (`/kssetup`, `/setscript`, `/generatekey`, `/redeem-key`, `/whitelist`, `/setroles`, `/hwid reset`, `/overview`). |
| 09 | [`09-mapping-to-lua-aegis.md`](./09-mapping-to-lua-aegis.md) | Side-by-side mapping JUNKIE ↔ existing `lua-aegis` models + identified gaps to fill. |
| 10 | [`10-implementation-roadmap.md`](./10-implementation-roadmap.md) | Phased 5-day plan (DB+DAL → admin CRUD → public flow → analytics+abuse) with SQL migrations + file layout. |
| 11 | [`11-security-threat-model.md`](./11-security-threat-model.md) | 7-threat catalog with concrete mitigations (headless browsers, hash replay, key sharing, VPN, userscripts, webhook spoof, Discord-account spam). |
| 12 | [`12-source-index.md`](./12-source-index.md) | Every URL consulted, with notes on what to re-check during implementation. |

## TL;DR

**JUNKIE = key-system + reward-locker SaaS for Roblox script developers.** Script users complete ad-link checkpoints (Linkvertise, Work.ink, Lootlabs, …) → earn a time-bounded HWID-bound `script_key` that the Roblox executor loader accepts. Script owners get ad-revenue share + a Discord bot to manage users + shop-webhook integration for paid keys.

**`lua-aegis` already has** the model types ([`models/idx/rewards.models.ts`](../lua-aegis/models/idx/rewards.models.ts)), an admin controller stub, and the dashboard UI scaffolded — but **zero DB schema, zero DAL, zero public flow**. That's tomorrow's work, scoped in file 10.

**Critical wire-format files to skim before implementing the public flow**: file 04 (provider verifiers) and file 05 (anti-bypass defensive stack). These define what your `/r/[slug]/callback` endpoint actually has to do to verify a checkpoint completion.

## Sources

Every claim in files 09 / 10 / 11 traces back to a primary source quoted in files 01-08 or listed in [file 12](./12-source-index.md). The Linkvertise anti-bypass PDF in particular is reproduced verbatim in file 04 — that's the most security-critical piece of the whole system.
