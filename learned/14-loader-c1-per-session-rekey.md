# 14 — Loader C1 fix: per-session re-key (format-2) + H3

> **Date:** 2026-05-31 · **Status:** SOURCE changes done (not built/deployed).
> Closes audit `13`'s **C1** (dump-once-redistribute) for re-obfuscated scripts + **H3** (FFA static key + unlimited /pl).

## What it does
A **format-2** script's R2 blob is `CORE = AK1(branded_luraph, IK)` where `IK = HMAC(BS_SECRET,'ikv1:'+uuid+':'+obf_build)`. **IK never leaves the server.** At `/start` the server decrypts CORE with IK and **re-encrypts per session**: `rk = HMAC(derive_envelope_key(BS,session_id,'session'), 'rkv1:'+session.hwid)`, sends `reblob` as envelope field `s`. The loader recomputes the same `rk` locally (it holds `session_envelope_key` from `/init` + `local_hwid`) — `rk` never travels the wire. Wrong/absent `rk` → `ak1.decrypt_b64` nil → `script_load_failed`. A captured CORE/preload blob is inert without a live authenticated `/start`.

## Why this shape (rejected alternatives)
- **Client-side blinding** (ship `ek`+`mk`, loader unblinds IK): REJECTED — `ek,mk,hwid` all cross one handshake → one capture reconstructs the *per-build* IK → redistributable until next re-upload. Fails the "fresh per execution" + "not a frozen redistributable" criteria.
- **`gethwid()` binding**: REJECTED — loader never calls UNC `gethwid()`; `lua_aegis.hwid.get()` is the server-canonical `/init` hash. Binding to `client_hwid` (/start probe) would resurrect the Delta /init→/start drift bug → silent decrypt-fail loop. **Bind to the /init hwid on both sides** (server `session.hwid` / loader `ctx.local_hwid`), which `session_start` does NOT overwrite (`session_set_binding` writes a separate `bound_hwid_hash`).
- Reuses existing AK1 + `hmac_sha256` + `derive_envelope_key` — no new cipher, no 2nd Luraph pass, zero wrapper-line-count impact.

## Honest residual (do NOT over-claim)
KILLS mass redistribution of a free self-contained file + H3. Does **NOT** stop a valid-key holder dumping `user_obf` in their own live session (H1, out of scope) → needs binding woven into user-code constants (Luarmor-style), DEFERRED. Same-machine same-session replay works until TTL.

## Files
crypto `core/crypto/derive_key.ts` (`derive_inner_key`, `derive_rekey_key`, `derive_ffa_cdn_key(build_tag?)`) · build `core/loader/luraph.ts` (`obfuscate_and_store`, flag `LUA_AEGIS_OBF_FORMAT2`) · `/start` `controller/v9/v9.auth_start.controller.ts` (`__rekey_core`, `__format2_loader_guard`, field `s`) · `/init` stashes `loader_version` in session metadata · `/pl` `v9.preload.controller.ts` (format-2 marker + per-IP rate limit 60/60s + FFA build_tag) · gate `core/loader/loader_version.ts` (`__FORMAT2_MIN_LOADER_VERSION`, MAX default, gitignored `.format2_min_loader_version`) · loader `core/loader/loader.template.lua` (`__auth_start` reads `start_response.s`→`ctx.reblob`; `__execute_script` rk-decrypt branch) · DB migration `092_obf_format_session_rekey.sql` (`obf_format` default 1, `obf_build`) + atomic write in `script_set_obfuscated_artifacts` · dashboard "Hardened" chip from `obf_format>=2`.

## Rollout (no-garbage 4-fase, ON VPS — never build loader from dev)
1. backup → migrate → deploy TS (flag OFF, `.format2_min_loader_version` absent→MAX) = zero behavior change.
2. `npm run build-loader` on VPS (records `T_new` + writes `.min_loader_version`) → write `T_new` to `.format2_min_loader_version` → `pm2 reload` → `loader-safe`.
3. wait ≥15 min (CF s-maxage 300 + bootstrap 300 + drain); confirm zero `format2_needs_new_loader` hits at /start.
4. set `LUA_AEGIS_OBF_FORMAT2=1` + reload. New uploads/re-obf → format-2; old stay format-1. Rollback = unset flag.
Guard: old 1-arg loader meeting a format-2 body → `/start` `__format2_loader_guard` → OUTDATED_LOADER → self-heal (never garbage).

## Verify done
`tsc --noEmit` ✓ · `loader-safe` ✓ · 3 review agents (correctness/quality/security) → no bugs, no exploitable findings, server↔loader `rk` byte-identical confirmed numerically.
