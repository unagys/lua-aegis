# 15 — Loader env-logger / introspection defense

Companion to [13-loader-runtime-security-audit.md](./13-loader-runtime-security-audit.md)
and [14-loader-c1-per-session-rekey.md](./14-loader-c1-per-session-rekey.md). Scope: an
**environment logger** — an attacker script that logs a Roblox loader's use of the Luau
environment to steal secrets (script_key, HWID, envelope key) or capture the decrypted
delivered source.

## 0. The ceiling (read first)

Same physics as doc 13 §0: on a Potassium/Synapse/Wave-class executor the attacker owns
the VM. *"The script can eventually be observed in memory is a law of physics, not a bug."*
You cannot make a loader **un-loggable**. Realistic goals only:
1. Defeat the *commodity* env-logger (metatable + hookfunction + filtergc). — **already done.**
2. Make whatever IS logged **inert offline** (session-binding). — the durable lever (C1.a).

## 1. What an env logger does (vectors)

- **Metatable logger** — `__index`/`__newindex` on `_G`/`getgenv()`/`getrenv()` → logs every global read.
- **Function-hook logger** — hook `loadstring`/`request`/`HttpGet`/`print`/`pcall` → logs args+returns (where the decrypted source leaks).
- **GC/debug introspector** — `getgc`/`filtergc` + `debug.getupvalue/getconstant/getproto` → reads loader closures.
- **Off-thread hook** — `oth.hook` runs the hook body on an isolated thread; `isfunctionhooked` stays false, `getinfo` unchanged, 0 frames elapse.

## 2. Already defended (baseline — do NOT re-add)

| Vector | Existing defense | Location |
|---|---|---|
| Metatable `__index` logger on `_G`/genv | reads use `rawget(_G,name)` → bypasses `__index` entirely | `__resolve` L213-223, `__resolve_global` L360-378 |
| Late global reads | early-capture all exec/stdlib refs into sealed locals/upvalues at load | "Std Lib Snapshots" L332-352, "Exec Anti-Tamper API" L360-385 |
| `debug.getupvalue`/`filtergc` reads secrets | `newcclosure` on every secret-bearing closure + VULN-001 probe that proves newcclosure really hides upvalues (kicks stubs); public fields nilled | L387-423; `__bs_k` L1380-1423 |
| `getfenv` env swap | `debug.setsafeenv(true)` canary + re-check `getsafeenv` | L439-444, L1580-1586 |
| Hooked `request`/`HttpGet` (HttpSpy) | 3-layer: unhook → `clonefunction` private clone → `getgc` flip HttpSpy `enabled` upvalue. Soft-neutralize, never kick | L199-328 |
| `getgc` reads plaintext source | GC-wipe (`source=nil` + `collectgarbage`) + newcclosure-wrap compiled chunk | L3847-3855, L3869-3874 |
| Fn swap / hook of loader fns | `anti_tamper` (isfunctionhooked, rawequal identity guard, 7-layer loadstring-hook detect, getgc dump-token scan, antidebug decoy-metatable sweep) → **bans** | L1574-2299 |

Commodity env-loggers are already beaten. Only the gaps below remain.

## 3. Remaining gaps (ranked)

- **🟠 H1 — `oth.hook` on `loadstring`** (main gap). Off-thread → slips every probe + frame-gap. `oth.hook(loadstring, fn)` captures the decrypted source. Intentionally not detected today (can't ban `oth` presence). **Open.**
- **🟡 M3 — `debug.getupvalue/getconstant` POST-exec.** Anti-tamper stops at `loadstring`; the running script's constants/upvalues are protected only by the one-shot newcclosure wrap. **Intentionally undefended** (live sweep false-kicks the script's own hooks).
- **🟠 H2 — `script_key` plaintext in `_G`.** Sibling script hooking `_G.__index` reads the pasted key before it's nilled. The OUTDATED_LOADER self-heal path re-plants it → a fresh plaintext window. Base read is inherent to paste-key UX.
- **🟡 M4 — `getgc` dump-token scan** bypassed by renamed locals / runtime-built strings. Defense-in-depth only.
- **⚫ C1 — dump-once → redistribute.** Delivered blob is byte-identical, no live session tie → `loadstring(dump)("0"*32)` runs offline forever. Partially fixed (doc 14 per-session blob rekey); constant-weaving deferred.

## 4. Proposed changes ("ubahnya apa aja")

### A. H2.a — kill the OUTDATED_LOADER key re-plant  · `[DROP-IN]` · quick win
- **File:** `loader.template.lua`, OUTDATED_LOADER self-heal path.
- **Change:** when re-fetching a fresh loader, do NOT re-write `script_key` into any global env. Hand the key to the fresh loader via the **private vararg** path (mirror `__entry_user_key` / consume-once at L3240-3280), or require a clean re-execute.
- **Effect:** closes the self-inflicted ~ms plaintext-key window. Trades a little auto-heal convenience.
- **Cost:** small, single file. Needs `build-loader` + VPS rebuild.

### B. H1 boundary probe  · `[DROP-IN]` · targets 95% stock dumpers
- **File:** `loader.template.lua`, `__execute_script` (~L3767-3897), immediately before `stdlib.loadstring(__script_source)` (~L3829-3831).
- **Change:** resolve `oth` via `__resolve_global` and, at the boundary, check: `oth.is_hook_thread()`, `rawequal(loadstring, stdlib.loadstring)`, and `debug.getinfo(loadstring,'S').source/.what` shape. On suspicion → existing tamper response (`__send_tamper_report` → `crash_after` → `kick_by_key`) or a softer abort.
- **Effect:** catches commodity `oth.hook` dumpers. Arms race — kernel-level still wins (accepted).
- **Cost:** small, single file. `build-loader` + rebuild.

### C. `setstackhidden` on loader closures  · `[ADDITIVE]` · low-risk
- **File:** `loader.template.lua`.
- **Change:** resolve `setstackhidden` via `__resolve_global`; apply `setstackhidden(fn,true)` to the sealed helpers, `security.*` fns, and the newcclosure-wrapped user chunk (L3869-3874). No-op where unsupported.
- **Effect:** hides loader fns from call-stack-based loggers (`debug.getcallstack`).
- **Cost:** small, single file. `build-loader` + rebuild.

### D. C1.a — session-math constant-weaving  · `[DESIGN]` · highest leverage, project-sized
- **Files:** server-side per-session obfuscation/serve pipeline (v9 `script_serve` controller + `wrap_script.ts` / `build-loader`) + loader-side chunk-arg passing.
- **Change:** derive per-session constants `a/b/c = HMAC(session_envelope_key, …)` and **weave them into the user script's own literals** so the script only decodes with the live session's constants; the loader passes them into the chunk. A logged/dumped copy mis-decodes offline.
- **Effect:** makes env-LOGGING worthless — what you capture is session-specific garbage outside a live session. This is the only durable answer (also devalues M3).
- **Status:** partially landed (doc 14 blob-level rekey); constant-level weaving still **deferred**.
- **Cost:** large — server + loader + obf pipeline. Treat as a project, not a patch.

## 5. Priority & non-goals

- **Do:** B+C (one loader edit + rebuild, raises cost vs stock dumpers) → A (closes self-inflicted window) → scope D as a project.
- **Don't (intentional):** no naive post-exec live sweep (M3 false-kicks); don't expand `getgc` signatures (M4 cat-and-mouse, zero payoff); keep anti-HttpSpy soft (no kick).
- **Workflow:** every `loader.template.lua` edit = `npm run build-loader` → commit → push → VPS pull → `pm2 reload`. Never commit a dev-built artifact.

## 6. C1.a design — session-math constant-weaving (the real "no env logger" lever)

**Goal:** even after the format-2 `rk`-decrypt, the user source still has WOVEN literals that need a session-delivered value to unweave → a logged/dumped/loadstring-captured source is **inert offline**. Closes the doc-14 residual where the `rk`-decrypted plaintext is fully runnable.

**Current state (verified, pipeline map):**
- format-2 binds the WIRE blob only: `CORE` (inner-encrypted with stable `IK`) → re-keyed per session to `rk = HMAC(session_envelope_key,'rkv1:'+hwid)[:32]`, shipped as `/start` field `s`. A captured wire blob is inert offline ✓.
- BUT the DECODED source is byte-identical across sessions. The only session value reaching the user chunk is `cdn_key` (`task.spawn(__script_function, ctx.cdn_key)`, loader L3894), and the wrapper only **gates on its hex shape** — never uses it to decode a literal.
- Weave injection point = `core/loader/wrap_script.ts:321` (user source concatenated **verbatim**, before Luraph). Session values available at decode (`__execute_script`): `session_envelope_key`, `local_hwid`, `rk`, `cdn_key`.

**Mechanism (two-stage, mirrors format-2):**
1. **Upload weave** (`wrap_script.ts`): transform user-source string/number literals with a stable per-script key `W = HMAC(BS_SECRET,'weavev1:'+script_id)[:32]`. strings → `__uw("<xor_b64>")`; small ints → W-keyed arithmetic. woven source → Luraph → store (downstream unchanged).
2. **Session delivery of W:** new `/start` field `w = ak1_encrypt_b64(W, rk)` (W bound to the session via the SAME `rk`; never plaintext on the wire).
3. **Loader threads W in:** decrypt `w` with `rk` → pass alongside cdn_key: `task.spawn(__script_function, ctx.cdn_key, __W)` (L3894) + extend the wrapper signature.
4. **Runtime unweave shim** (`wrap_script.ts`): `__uw(ct)` decodes literals using `W` read from the injected env (NOT a source literal). no W → literals stay garbage → script non-functional.

**Effect:** a loadstring-capture / env-log of the decoded source is WOVEN; without the session-delivered `w` (+ `rk` to decrypt it), it won't run offline → mass redistribution + offline reuse dead. also devalues post-exec `getconstant` (constants are woven until the shim runs).

**Honest residual (accepted ceiling):** a valid-key holder who captures BOTH the woven source AND `w`+`rk` in their own live session can unweave offline. closing that needs PER-SESSION re-weaving of the source (re-transform every execution) = infeasible at scale. so C1.a kills mass-redistribution + defeats the commodity env-logger (it rarely also grabs+keeps the decrypted W), but a determined live dumper still wins — same ceiling as doc-14.

**Hardest piece / main risk:** the literal-weave must parse user Lua **at the tokenizer level** (NOT regex) so it never breaks valid code — strings with escapes, `[[ long strings ]]`, comments, and numbers in every form (hex, float, exp). This is the bulk of the work + the failure mode (a mis-parse = broken customer script).

**Rollout (mirror format-2's 4-phase):** flag `LUA_AEGIS_WEAVE` → migrate + deploy TS (flag off) → build loader on VPS + write `.weave_min_loader_version` guard (kick OUTDATED for self-heal if a session's loader is too old to thread W) → drain ≥15min → flip flag. rollback = unset flag (un-woven uploads keep working). weave applies on save/re-obfuscate; old scripts unaffected until re-saved.

**Effort:** project-sized. server (`wrap_script` weave + `__uw` shim + `/start` `w` field) + loader (thread W → build-loader) + the Lua tokenizer-weaver (the long pole). NOT a patch.
