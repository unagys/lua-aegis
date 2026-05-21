# 11 — Security threat model

Seven concrete attack vectors against the rewards subsystem, with concrete mitigations. Read before shipping Phase 3.

---

## Threat 1: Bypass services (BL Key Bypass, bypass.tools, etc.)

**Attack:** user pastes the JUNKIE reward URL into a 3rd-party site. That site uses headless Chrome + cookie-stuffing to walk Linkvertise → captures `?hash=` → returns to user.

**Mitigations:**

1. **Single-use hash on Linkvertise side** (10s TTL, deleted on first verify). If the bypass service captures hash A and sends to user, user must complete the rest of the flow in their browser → IP/fingerprint mismatch.
2. **IPQS check on the request's IP**: bypass services have characteristic ASNs (datacenter providers like Hetzner, OVH, M247).
3. **FingerprintJS Pro**: if visitor_id doesn't match the one that started the flow, reject.
4. **Strong defense (recommended)**: tie `click_token` to `(visitor_id, ip_hash)` at `/start`. Each step's `/callback` rechecks the tuple. If tuple drifts → reject + mark click as `blocked` in DB.

---

## Threat 2: Userscript-based click bots (Tampermonkey, Greasemonkey)

**Attack:** browser extension auto-clicks Linkvertise's "Continue" → reaches end of flow without watching ad.

**Mitigations:**

1. **Linkvertise's own anti-bypass** — their server-side check that user *actually* spent time on the ad-step. We get this for free by using their official anti-bypass token.
2. **Cloudflare Turnstile** at our landing page level (`/r/[slug]`) — adds a JS challenge userscripts often fail.
3. **DOM-canary technique**: inject a hidden element with a non-obvious selector; if a userscript matches `.continue, .skip` patterns and clicks it, log + flag the click.
4. **Detection-of-detection-evasion**: known userscripts modify `navigator.webdriver`, alter `navigator.plugins`, etc. — can be probed client-side and sent with the start request.

---

## Threat 3: Key sharing across machines

**Attack:** user completes flow once, shares the script_key in Discord/Twitter to 1000 friends.

**Mitigations:**

1. **HWID binding on first script execution** — already implemented in lua-aegis loader at [`core/loader/loader.template.lua`](../lua-aegis/core/loader/loader.template.lua) via `hwid.get()` + `hwid.set()`.
2. **`hwid_limit` on the reward** = strictly N devices. `hwid_limit=1` makes it strictly single-machine.
3. **Watermark trick**: log first-N `(HWID, IP, region)` tuples for each key. If wildly different (10+ distinct ASNs in 1h), flag the key → kill all sessions → require re-claim.
4. **Discord ID binding** when `require_dc_oauth2=true`: the key is tied to a Discord user_id. Reused on a different Discord account → reject.

---

## Threat 4: VPN-rotated key farming

**Attack:** one person, 50 Mullvad exits, claims 50 keys.

**Mitigations:**

1. **`reward.block_vpn = true`** → IPQS check at `/start`; reject if `vpn=true` or `fraud_score>=75`.
2. **Cooldown per-IP and per-visitor_id**: `reward.cooldown_seconds` field; subsequent claims rejected within window.
3. **Discord OAuth gate**: `require_dc_oauth2=true` forces 1 Discord account per claim. Discord throttles account creation (phone verification, etc.) — adds significant friction.
4. **Combine**: cooldown by `(IP, visitor_id, discord_id)` triplet — must vary all three to spam.

---

## Threat 5: Replay of cached hashes

**Attack:** capture a valid hash, replay 10 times within the 10-second window.

**Mitigations:**

1. **Linkvertise's verify endpoint deletes hash on first successful verify** (structural — we get this for free).
2. **Our `reward_completions` table has `UNIQUE (click_id, checkpoint_id)`** — same click can't re-complete same checkpoint. Even if Linkvertise's window misbehaves, we enforce per-click idempotency.
3. **Idempotency on the callback endpoint**: every callback URL includes `click_token` + `step` + `hash`; double-call no-ops.

---

## Threat 6: Stealing webhook secrets / spoofing shop events

**Attack:** attacker discovers webhook URL, POSTs fake order events → free keys.

**Mitigations:**

1. **HMAC-SHA256 verification** on every webhook POST (raw body bytes, constant-time compare).
2. **Per-webhook secret**, rotatable from the admin UI.
3. **Idempotency**: `reward_webhook_events.external_id` UNIQUE → same `order.id` can only fire once.
4. **Optional IP allowlist** (store providers usually publish their source IPs — restrict the endpoint to those at the firewall/middleware layer).
5. **Rate limit**: webhook endpoint accepts e.g. ≤60 req/min/IP to limit brute force on the HMAC.

---

## Threat 7: Bot mass-signup via Discord OAuth

**Attack:** spawn 1000 throwaway Discord accounts, OAuth-claim 1000 keys.

**Mitigations:**

1. **Discord OAuth scope `identify` only** — JUNKIE/Luarmor confirm this is the minimum (no `email`, no `guilds.join`).
2. **Add server-membership requirement**: scope `guilds` (read-only), check user is in owner's Discord server. Server membership adds friction (must be invited / join).
3. **Discord account age check**: request `user.created_at` via Discord API; reject if account younger than e.g. 7 days. New Discord accounts also have stricter rate-limits and are more often phone-verified.
4. **Connect Discord ID to claim**: `require_dc_oauth2=true` + cooldown_seconds per discord_id forces real account re-use.

---

## Defense layering summary

No single mitigation stops everything. The system works because attackers must defeat **all six layers** for a successful bypass:

```
Layer 1: Cloudflare Turnstile         (blocks naive bots)
Layer 2: FingerprintJS visitor ID     (binds session to device)
Layer 3: IPQS proxy/VPN check         (blocks datacenter IPs)
Layer 4: Provider's anti-bypass       (Linkvertise/Work.ink/Lootlabs)
Layer 5: Discord OAuth gate           (forces real account)
Layer 6: HWID binding on execution    (final ring — only runs on bound device)
```

Even a 95% legit-completion rate is profitable (per Luarmor's data: ~2% of traffic bypasses, still leaves 98% as ad-revenue-generating). **Don't over-engineer to chase the last 2%** — optimize for smooth UX on legit users, friction for VPN/datacenter, hard block for known bypass services.
