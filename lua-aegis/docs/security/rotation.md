# Secrets Rotation Runbook — lua-aegis v9

This runbook walks through rotating each long-lived server secret WITHOUT breaking live sessions or rendered loaders. Read all of section 0 before touching production.

---

## 0. Pre-flight (every rotation)

1. Schedule the rotation in a low-traffic window. Active session count is on `/dashboard` → server health.
2. Snapshot the current secret(s) from your secret manager (1Password / Vault / etc) — you'll need them for the dual-verify grace period.
3. Run `npm run db:backup` and confirm the dump landed in `backups/`.
4. Notify the team in `#ops` so nobody else triggers a deploy mid-rotation.

The general pattern for every secret below: **introduce v2 alongside v1, dual-verify for a grace period, then retire v1.** Never replace v1 with v2 atomically — that breaks every loader / session in flight.

---

## 1. `BOOTSTRAP_SECRET` (highest blast radius)

This secret derives:
- `loader_v9_key` = HMAC(BS, `'loader:' + script_uuid`) — baked into every rendered loader; verifies bsdata HMAC + envelopes /init responses
- `session_envelope_key` = HMAC(BS, `'session:' + session_id`) — both sides of every /v9/start, /v9/heartbeat, /v9/preload, /v9/script frame
- `derive_cdn_key`, `derive_ffa_cdn_key` — encrypts every CDN script blob
- `_pl_key`, `s_wire_key`, `gyj_wire_key` (preload tokens) — every `_bsdata0` ever rendered

Rotation invalidates: every rendered loader (loaders re-download to get the new bsdata HMAC + new preload tokens) AND every active session (session_envelope_key changes mid-flight).

### Procedure

1. **Day -7**: announce the rotation. Project owners must be ready to re-distribute their loader files.
2. **Day 0, T+0**: deploy with BOTH `BOOTSTRAP_SECRET` and `BOOTSTRAP_SECRET_V2` env vars set. Update `lib/env.ts` so v9 controllers prefer V2 for SIGNING new responses but VERIFY against either V1 or V2 for inbound envelopes/bsdata. Loader template render now uses V2.
3. **Day 0, T+15min**: kick all active v9 sessions via the dashboard "Restart Script" action (this forces clean re-init under V2). v8 sessions are unaffected (different key derivation).
4. **Day +14**: deprecation window for V1-rendered loaders ends. Remove `BOOTSTRAP_SECRET` env var, keep only `BOOTSTRAP_SECRET_V2`. Rename code references back to `BOOTSTRAP_SECRET` for the next rotation cycle.

### Code change template (dual-verify)

```ts
// lib/env.ts
const __bs_v1 = process.env.BOOTSTRAP_SECRET    // legacy
const __bs_v2 = process.env.BOOTSTRAP_SECRET_V2 // new

// for SIGNING new artifacts: always use v2
export const bootstrap_secret_active = __bs_v2 ?? __bs_v1!

// for VERIFYING inbound: try v2, fall back to v1
export function verify_envelope_dual(/* ... */) {
  const __try_v2 = open_v9(envelope, derive_envelope_key(__bs_v2 ?? '', ctx, dir))
  if (__try_v2.ok) return __try_v2
  if (__bs_v1) return open_v9(envelope, derive_envelope_key(__bs_v1, ctx, dir))
  return __try_v2  // returns the v2 failure
}
```

---

## 2. `SESSION_SECRET`

Used by `hash.hash_ip` and `hash.hash_hwid` — the salt for fingerprint hashes stored on session rows + key rows.

Rotation invalidates: HWID binding checks. A user whose `bound_hwid_hash` was computed under v1 will fail the binding check under v2 even from the same machine. This is a **silent kick on next heartbeat** — loud breakage if rotated without grace.

### Procedure

1. Add `SESSION_SECRET_V2` to env. Update `hash.hash_hwid` callers to compute BOTH hashes and store both on the session row (new columns `bound_hwid_hash_v2 TEXT NULL` via migration 035).
2. Heartbeat binding check accepts a match against either `bound_hwid_hash` (v1) OR `bound_hwid_hash_v2`.
3. After 14 days (sessions naturally cycle out — TTL is 90s), drop `bound_hwid_hash` column (migration 036), retire v1 env var.

---

## 3. `JWT_SECRET` and `JWT_REFRESH_SECRET`

Dashboard auth only. Doesn't affect loader / scripts.

### Procedure

1. Add `JWT_SECRET_V2`. Update token MINTER to use v2. Update verifier to try v2 first, fall back to v1.
2. After `JWT_EXPIRES_IN` (default 15m) elapses, every access token is v2. After `JWT_REFRESH_EXPIRES_IN` (7d) elapses, every refresh token is v2 (logged-in users renew automatically).
3. After 7d + buffer (10d total), retire v1.

---

## 4. `INTERNAL_API_KEY` and bot-facing API keys

If used by the Discord bot or internal scripts: coordinate with bot deploy. Add v2 env var; bot accepts either; deploy bot with v2 only after grace period.

---

## 5. `SCRIPT_ENCRYPTION_KEY` and `SCRIPT_HMAC_SECRET`

These encrypt script files at rest in R2. Rotating them requires re-encrypting every existing script blob — a big migration job.

### Procedure (one-time, careful)

1. Read current secret. Decrypt all script blobs into memory. Encrypt with new secret. Write back to R2 under same paths.
2. Switch env var atomically (no dual-verify because the blob has only ONE valid decryption key at a time).
3. Verify by re-running `/v9/pl` for a sample script in a staging executor.

---

## 6. Verification after every rotation

- [ ] `npx tsc --noEmit` zero new errors
- [ ] Sample loader downloaded post-rotation passes `npx tsx scripts/assert_loader_safe.ts`
- [ ] One test execution in Roblox Studio reaches "script loaded" toast
- [ ] `/dashboard` health page shows 0 spike in `auth.failure` audit events
- [ ] After 24h, ratio of v1-verified vs v2-verified envelopes (via audit log query) matches expected migration curve

---

## Anti-patterns (do not do)

- **Don't** rotate two unrelated secrets in the same deploy. If something breaks, you can't isolate which rotation caused it.
- **Don't** force-expire all sessions to "force re-auth onto v2". Some loaders auto-restart aggressively and you'll DDoS your own /v9/init endpoint.
- **Don't** keep dual-verify enabled forever. The grace window is also an attack window — an attacker who exfiltrated v1 stays valid until you retire it.
- **Don't** leave dev fallback strings (`'lua-aegis-dev-bootstrap'` etc) in the v2 env var "just to test the dual-verify path". `req_secret_strict` will refuse to start the server in production with a known-weak value, and rightly so.
