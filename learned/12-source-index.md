# 12 — Source index

Every URL consulted while preparing this research, plus notes on what to re-check during implementation.

## Primary sources (already consulted)

### JUNKIE / jnkie.com

| URL | What we got |
|---|---|
| `https://jnkie.com` | 403 on WebFetch — Cloudflare-protected; bypassed via search snippets. |
| [https://docs.jnkie.com/llms.txt](https://docs.jnkie.com/llms.txt) | Top-level documentation index. |
| [https://docs.jnkie.com/llms-full.txt](https://docs.jnkie.com/llms-full.txt) | Expanded doc overview. |
| [https://docs.jnkie.com/sitemap.md](https://docs.jnkie.com/sitemap.md) | Full URL inventory. |
| [https://docs.jnkie.com/rest-api/models.md](https://docs.jnkie.com/rest-api/models.md) | **Full data-model dump** (used verbatim in file 02). |
| [https://docs.jnkie.com/rest-api/services.md](https://docs.jnkie.com/rest-api/services.md) | Services endpoints + payload examples. |
| [https://docs.jnkie.com/rest-api/providers.md](https://docs.jnkie.com/rest-api/providers.md) | Providers endpoints; streak fields; user_select/user_time. |
| [https://docs.jnkie.com/rest-api/integrations.md](https://docs.jnkie.com/rest-api/integrations.md) | Integration types list (config details incomplete). |
| [https://docs.jnkie.com/rest-api/keys.md](https://docs.jnkie.com/rest-api/keys.md) | Keys CRUD + batch + reset-hwid. |
| [https://docs.jnkie.com/rest-api/hwid-bans.md](https://docs.jnkie.com/rest-api/hwid-bans.md) | HWID ban endpoints + `invalidate_keys` flag. |
| [https://docs.jnkie.com/rest-api/live-users.md](https://docs.jnkie.com/rest-api/live-users.md) | LiveSession heartbeat model. |
| [https://docs.jnkie.com/roblox-sdk/external-loader.md](https://docs.jnkie.com/roblox-sdk/external-loader.md) | External Loader pattern + Lua sample. |
| [https://docs.jnkie.com/roblox-sdk/inline-ui.md](https://docs.jnkie.com/roblox-sdk/inline-ui.md) | Inline UI pattern + check_key flow. |
| [https://docs.jnkie.com/roblox-sdk/runtime-variables.md](https://docs.jnkie.com/roblox-sdk/runtime-variables.md) | `JD_*` globals. |
| [https://docs.jnkie.com/roblox-sdk/keyless-setup.md](https://docs.jnkie.com/roblox-sdk/keyless-setup.md) | Keyless mode (`SCRIPT_KEY = "KEYLESS"`). |
| [https://docs.jnkie.com/roblox-sdk/premium-only-setup.md](https://docs.jnkie.com/roblox-sdk/premium-only-setup.md) | Premium-only setup (Discord-bot whitelist). |
| [https://docs.jnkie.com/shop-webhooks/setup-and-config.md](https://docs.jnkie.com/shop-webhooks/setup-and-config.md) | Webhook URL + secret config. |
| [https://docs.jnkie.com/shop-webhooks/security-and-hmac.md](https://docs.jnkie.com/shop-webhooks/security-and-hmac.md) | HMAC-SHA1/256/512 options + X-Signature header. |
| [https://docs.jnkie.com/shop-webhooks/custom-conditions.md](https://docs.jnkie.com/shop-webhooks/custom-conditions.md) | Visual rule builder + dot-path fields. |
| [https://docs.jnkie.com/integrations/linkvertise.md](https://docs.jnkie.com/integrations/linkvertise.md) | Publisher ID + anti-bypass token (config side). |
| [https://docs.jnkie.com/integrations/work.ink.md](https://docs.jnkie.com/integrations/work.ink.md) | Work.ink API key retrieval (config side). |
| [https://docs.jnkie.com/integrations/lootlabs.md](https://docs.jnkie.com/integrations/lootlabs.md) | Lootlabs API key from Advanced tab (config side). |
| [https://docs.jnkie.com/discord-oauth2/setup.md](https://docs.jnkie.com/discord-oauth2/setup.md) | OAuth setup (scopes not documented by JUNKIE). |
| [https://docs.jnkie.com/discord-bot/setup.md](https://docs.jnkie.com/discord-bot/setup.md) | **Full bot command surface** (used in file 08). |
| [https://docs.jnkie.com/cloudflare-turnstile-captcha/setup.md](https://docs.jnkie.com/cloudflare-turnstile-captcha/setup.md) | Turnstile before first checkpoint. |

### Provider primary docs (own developer portals)

| URL | What we got |
|---|---|
| `https://publisher.linkvertise.com/documentations/Anti_Bypass_Documentation.pdf` | **Linkvertise anti-bypass verbatim** (hash format, 10s TTL, verify endpoint, response codes). Quoted in file 04. |
| [https://blog.work.ink/migrating-from-the-linkvertise-anti-bypass-system-to-the-work-ink-key-system/](https://blog.work.ink/migrating-from-the-linkvertise-anti-bypass-system-to-the-work-ink-key-system/) | Work.ink vs Linkvertise diff + NodeJS sample (quoted in file 04). |
| [https://blog.work.ink/using-the-key-system-to-make-money-with-your-software/](https://blog.work.ink/using-the-key-system-to-make-money-with-your-software/) | Work.ink key system overview. |
| [https://help.lootlabs.gg/en/article/lootlabs-api-documentation-1k0hn73/](https://help.lootlabs.gg/en/article/lootlabs-api-documentation-1k0hn73/) | Lootlabs Content Locker API. |
| [https://help.lootlabs.gg/en/article/lootlabs-redirect-api-anti-bypass-9o0tky/](https://help.lootlabs.gg/en/article/lootlabs-redirect-api-anti-bypass-9o0tky/) | Lootlabs URL Encryptor + AES-256 wire format. |
| [https://help.lootlabs.gg/en/article/lootlabs-statistics-api-8fdf3a/](https://help.lootlabs.gg/en/article/lootlabs-statistics-api-8fdf3a/) | Lootlabs reporting API. |

### Competitor reference

| URL | What we got |
|---|---|
| [https://docs.luarmor.net/](https://docs.luarmor.net/) | Luarmor docs entry. |
| [https://docs.luarmor.net/ad-system-rewards/anti-bypass-policy](https://docs.luarmor.net/ad-system-rewards/anti-bypass-policy) | **Luarmor's anti-bypass policy** + 2500-session blacklist anecdote (quoted in file 05). |
| [https://docs.luarmor.net/docs-for-3rd-parties/3rd-party-external-key-check-api](https://docs.luarmor.net/docs-for-3rd-parties/3rd-party-external-key-check-api) | Luarmor SHA1-signed external key-check flow. |

### Anti-bypass tooling

| URL | What we got |
|---|---|
| [https://developers.cloudflare.com/turnstile/get-started/server-side-validation/](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/) | Turnstile siteverify endpoint + 300s TTL + single-use. |
| [https://www.ipqualityscore.com/documentation/proxy-detection-api/overview](https://www.ipqualityscore.com/documentation/proxy-detection-api/overview) | IPQS proxy/VPN/Tor API + 25 data points + fraud_score. |
| [https://docs.fingerprint.com/docs/introduction](https://docs.fingerprint.com/docs/introduction) | FingerprintJS (open-source) vs Pro (server-side, 99.5%). |
| [https://github.com/fingerprintjs/fingerprintjs](https://github.com/fingerprintjs/fingerprintjs) | FingerprintJS open-source repo. |

---

## Sources to re-check during implementation

These are gaps to verify or expand when you actually start coding:

1. **Work.ink dashboard "For Developers" → "Key System"** — the full API docs are not on the public blog; you have to sign in to retrieve them. Validate the exact response shape of `/_api/v2/token/isValid` (especially error response when token expired vs not-found).

2. **Linkvertise Full Script API** — for the non-target-link (paste-link) flow if ever needed. The anti-bypass PDF is target-links only.

3. **JUNKIE per-integration pages not fetched**:
   - `https://docs.jnkie.com/integrations/lockr.md`
   - `https://docs.jnkie.com/integrations/shrtfly.md`
   - `https://docs.jnkie.com/integrations/shortjambo.md`
   - `https://docs.jnkie.com/integrations/cuty.io.md`
   - `https://docs.jnkie.com/integrations/shrinkearn.md`

   Each likely follows the same pattern as Linkvertise/Work.ink (publisher account → API key → verify endpoint). Fetch when implementing those adapters.

4. **Discord OAuth2 scope spec** — confirm `identify` + optional `guilds` is the minimum-scope wording before shipping the OAuth gate. Reference: [https://discord.com/developers/docs/topics/oauth2#shared-resources-oauth2-scopes](https://discord.com/developers/docs/topics/oauth2#shared-resources-oauth2-scopes).

5. **IPQS pricing & rate limits** — confirm free-tier limits (5000/month is the typical entry point). [https://www.ipqualityscore.com/plans](https://www.ipqualityscore.com/plans).

6. **FingerprintJS Pro pricing** — to gauge the cost of server-side fingerprinting for high-volume rewards. [https://fingerprint.com/pricing/](https://fingerprint.com/pricing/).

7. **SellAuth webhook format** — if you decide to officially support SellAuth as a shop integration (mentioned in JUNKIE docs as the example provider). Their public docs should describe their HMAC header + body shape.

8. **Cloudflare Turnstile pricing** — confirmed free for most use cases ([https://developers.cloudflare.com/turnstile/](https://developers.cloudflare.com/turnstile/)) — but verify enterprise quota if rewards traffic grows.

---

## Known unknowns (documented gaps in JUNKIE's docs)

- JUNKIE's `Integration.config` shape per type — inferred from each provider's own docs, but not officially documented by JUNKIE.
- JUNKIE's exact webhook event payload shape — only set-up steps documented; concrete `order.completed` body shape inferred from common e-commerce patterns.
- JUNKIE's Discord OAuth2 scopes — JUNKIE docs explicitly state *"the docs do not state which scopes are requested"*.
- JUNKIE's HMAC header name — example uses `X-Signature` but configurable per webhook.
- JUNKIE's replay-protection window for webhooks — not documented (industry standard is 5min from a `timestamp` header).

These all need empirical verification (set up a real JUNKIE account, capture the actual requests via Wireshark / ngrok) before being relied upon for production. For `lua-aegis`, we have the **freedom to define these ourselves** in a sensible way — we don't need to bug-compatibly mirror JUNKIE.
