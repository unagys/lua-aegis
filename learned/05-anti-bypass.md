# 05 — Anti-bypass / fingerprinting / VPN-block

## Bypass attack catalog

From Luarmor's public anti-bypass policy + general fraud-detection literature.

| # | Attack | How it works | Detection |
|---|---|---|---|
| 1 | **Headless browser** (Puppeteer/Playwright/Chrome `--headless`) | Bot loads the Linkvertise page, fakes scroll/click, captures the `?hash=` redirect. | UA mismatch, missing JS features (WebGL, plugins), `navigator.webdriver`, Canvas fingerprint anomalies, missing Permissions API, `--disable-blink-features=AutomationControlled` detection. |
| 2 | **Userscript / browser extension** | A Tampermonkey script injected into Linkvertise auto-clicks Continue → straight to hash. | Inject a CSP-violating canary script; detect via `MutationObserver` if hidden elements get accessed; UA check; known userscript matchers leave DOM artifacts. **Luarmor publicly admits scraping Discord bypass communities for plugin signatures.** |
| 3 | **3rd-party bypass APIs** (bypass.tools, BL Key Bypass) | User pastes the JUNKIE URL into a public service that does headless+cookie-stuff and returns the final hash. | These services have characteristic IP ranges (datacenter ASNs M247, Mullvad, etc.) — flag via IPQualityScore. Also: the request to JUNKIE comes from the user's browser but the hash was generated against a different IP than the request comes from → mismatch. |
| 4 | **Hash replay** | Capture a real hash from a friend, reuse on your own session. | Linkvertise's verify endpoint deletes the hash on verify → second request gets `FALSE`. **This is the primary structural defense — single-use tokens.** Same on Work.ink with `?deleteToken=1`. |
| 5 | **Key sharing** | One user completes the flow, distributes the script_key to 1000 friends. | HWID binding (first execution binds HWID; further executions on different machines → kick). `hwid_limit` caps shared use; `hwid_limit=1` makes it strictly single-machine. |
| 6 | **VPN rotation** | Same person loops through VPN exits to claim many keys. | IPQualityScore detects datacenter / known-VPN IPs (Mullvad, M247, etc.). `block_vpn` flag in `reward_settings` refuses keys to VPN traffic. Discord OAuth2 gate adds friction (need separate Discord per identity). |
| 7 | **Incognito spam** | Clear cookies + redo flow. | FingerprintJS Pro produces stable visitor ID **across incognito and clears** by hashing 100+ browser/device signals server-side. `block_incognito` flag. |
| 8 | **Datacenter / botnet** | Spawn cloud-VM instances, each gets its own IP + clean browser. | IPQS flags ASN as "hosting". Combine with FingerprintJS + Cloudflare Turnstile for layered defense. |

## Recommended defensive stack

```
┌─────────────────────────────────────────────────────────────────┐
│ 1. Cloudflare Turnstile (invisible widget on landing page)      │
│    → cf-turnstile-response token, verify server-side via        │
│      challenges.cloudflare.com/turnstile/v0/siteverify          │
│    → blocks naive bots BEFORE any provider redirect.            │
├─────────────────────────────────────────────────────────────────┤
│ 2. FingerprintJS visitor ID (free OR Pro)                       │
│    → bind to session/click_token; if same visitor_id seen N     │
│      times in 24h, throttle.                                    │
├─────────────────────────────────────────────────────────────────┤
│ 3. IPQualityScore proxy/VPN/Tor check                           │
│    → fraud_score >= 75 → friction prompt OR Discord OAuth.      │
│    → fraud_score >= 90 → outright block.                        │
├─────────────────────────────────────────────────────────────────┤
│ 4. Provider's own anti-bypass verify (Linkvertise hash, etc.)   │
│    → single-use, 10-second hash from real ad completion.        │
├─────────────────────────────────────────────────────────────────┤
│ 5. Discord OAuth2 gate                                          │
│    → optional `require_dc_oauth2` in reward_settings.           │
│    → minimum scope: `identify` (Discord user ID + username).    │
│    → bind Key.discord_id; subsequent claim attempts from same   │
│      discord_id within cooldown window are rejected.            │
├─────────────────────────────────────────────────────────────────┤
│ 6. HWID binding (already in lua-aegis loader)                   │
│    → final ring; key only works on the HWID it was first bound. │
└─────────────────────────────────────────────────────────────────┘
```

## Cloudflare Turnstile spec

- **Widget modes:** Managed (recommended) / Non-interactive / Invisible.
- **Token field:** rendered widget emits hidden input `name="cf-turnstile-response"`.
- **Verify endpoint:**
  ```
  POST https://challenges.cloudflare.com/turnstile/v0/siteverify
  body: secret=<server-secret>&response=<token>[&remoteip=<ip>]
  ```
  Accepts `application/x-www-form-urlencoded` or JSON; always returns JSON `{ success, "error-codes", challenge_ts, hostname, ... }`.
- **Token TTL:** 300 seconds.
- **Single-use:** each token can be validated **only once** — call siteverify exactly once per token, server-side. NEVER expose the secret client-side.

## FingerprintJS spec

- **Open-source library** — vulnerable to spoofing/reverse-engineering but free. 40+ signals client-side.
- **FingerprintJS Pro** — 100+ signals analyzed **server-side**, ~99.5% accuracy, survives incognito + cookie clear + cache wipe + browser restart. Per-month visitor quota pricing.

## IPQualityScore proxy/VPN spec

```
GET https://www.ipqualityscore.com/api/json/ip/<api_key>/<ip>
  ?strictness=0
  &allow_public_access_points=true
```

Response includes:
- `fraud_score: 0..100`
- `proxy: bool`
- `vpn: bool`
- `tor: bool`
- `active_vpn: bool`
- `recent_abuse: bool`
- `bot_status: bool`
- ASN data, geo (country, region, city, lat/lon)

Recommended cutoffs:
- `fraud_score >= 75` → require Discord OAuth
- `fraud_score >= 90` → reject

## Discord OAuth2 gating

- **Minimum scope:** `identify` (returns Discord user_id + username + discriminator + avatar).
- **Optional add-on scope:** `guilds` (read-only list of user's guilds) — enables server-membership requirement.
- Use `guilds` scope to require that the user is a member of the owner's Discord server before issuing a key. This adds significant friction for bot-account spam.
- Discord throttles account creation (phone verification, etc.) — combined with server-membership requirement, this raises the cost of automation drastically.

## Luarmor's policy (illustrative)

> *"More than 2500 sessions have been blacklisted and 1700+ discord IDs flagged for bypassing. Bypassed completions represent less than 2% of overall Luarmor ad traffic."*
> — Luarmor anti-bypass policy

**Lesson:** even a 98% legit-pass rate is profitable. Don't over-engineer to chase the last 2%. Optimize for **smooth UX** for legit users, **friction** for VPN/datacenter, **hard block** for known bypass services.
