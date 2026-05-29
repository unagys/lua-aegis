# 13 — Loader Runtime Security Audit (loader.template.lua + v9 keycheck)

> **Date:** 2026-05-30
> **Scope:** the *current* Roblox loader `lua-aegis/core/loader/loader.template.lua`
> (4398 lines) and the full server-side v9 auth/serve pipeline.
> **Type:** code-level offensive/defensive audit. No code was changed — this is an
> analysis artifact. Complements `05-anti-bypass.md` (concepts) and
> `11-security-threat-model.md` (model) with concrete, line-cited findings + patches.
> **Companion:** `skills/10-luarmor-reference.md` (the competitor we're benchmarked against).

---

## 0. How to read this doc

**Threat model (this decides every severity).** The attacker **is** the executor user.
On a Potassium/Synapse/Wave-class executor they hold full Luau VM control:
`debug.getconstants/getupvalues/getproto/getstack`, `hookfunction` + `oth.hook`
(off-thread), `getgc`/`filtergc`, `hookmetamethod`, `getrawmetatable`, `loadstring`,
`readfile/writefile`. Therefore **"the script can eventually be observed in memory"
is a law of physics here, not a bug.** Every loader defense is a *cost-raising*
exercise. So a finding is never graded on "can it be defeated" (everything can) but on:

- **Repeatability** — one-shot capture vs needs-fresh-effort-every-time.
- **Skill floor** — copy-paste skid vs experienced reverser.
- **Survivability** — does the result work *after redistribution* with no server / no key.

A vuln that lets a skid **dump once and redistribute a self-contained file** is far worse
than one that forces a skilled reverser to re-attack a live session each time. That gap
is the spine of this report.

**Severity / priority legend**

| Sev | Meaning | Prio | Meaning |
|-----|---------|------|---------|
| Critical | Defeats the core anti-leak value prop; cheap + repeatable + survives redistribution | P0 | Plan now, biggest lever |
| High | Real credential/script loss or a cheap server-side hole | P1 | Fix this cycle |
| Medium | Latent / bounded / design-debt risk | P2 | Schedule |
| Low | Hygiene, info, "less assurance than it looks" | P3 | Opportunistic |

**Evidence base (files read in full or mapped):** `loader.template.lua`; v9 controllers
`_v9_envelope.ts`, `v9.auth_init`, `v9.auth_start`, `v9.heartbeat`, `v9.script_serve`,
`v9.preload`; `core/loader/wrap_script.ts`; `controller/v4/v4.loader_serve.controller.ts`;
and `ak1.ts`, `envelope.ts`, `derive_key.ts`, `hash.ts`, `nonce_store.ts`,
`session_store.ts`, `env.ts`, `middleware.ts`, `lib/constants.ts`, `luraph.ts`, `r2.ts`.

> Patches below are marked **[DROP-IN]** (paste-able, verify signatures), **[DESIGN]**
> (architecture + skeleton), or **[NOTE]** (no code). Some signatures are from agent
> mapping — re-confirm against the live file before applying.

---

## 1. Findings at a glance

| ID | Finding | Sev | Prio | Truly fixable? |
|----|---------|-----|------|----------------|
| **C1** | Delivered script is self-contained → **dump once, redistribute forever**. Wrapper has no server gate; `cdn_marker` legacy/unvalidated; obfuscated blob is static | 🔴 Critical | P0 | Partial — raise cost massively (session-binding) |
| **H1** | `loadstring` dump at the decrypt→exec boundary via **`oth.hook`** is undetected; frame-gap only catches *yielding* dumps | 🟠 High | P0/P1 | Arms race — kill the skids |
| **H2** | `script_key` is a plaintext global (sibling-script exfil); OUTDATED_LOADER path **re-plants** it into `_G`/`getrenv`/`getsenv` | 🟠 High | P1 | Mostly inherent to paste-key UX |
| **H3** | FFA `cdn_key` is **static & permanent** per script; `/api/v9/pl` lost its replay guard **and** has no rate limit | 🟠 High | P1 | Yes |
| **M1** | `BOOTSTRAP_SECRET` is one global master behind *everything*; one leak collapses all layers; no rotation path | 🟡 Medium | P2 | Yes (design) |
| **M2** | AK1 integrity = **unkeyed** checksum; AK1-only fields (`i=` session_info, WS frames) forgeable by the key holder | 🟡 Medium | P2 | Yes |
| **M3** | **No live anti-tamper** after exec starts (by design); running script protected only by one-shot `newcclosure` wrap | 🟡 Medium | P2/P3 | Tradeoff |
| **M4** | `getgc` dump scan is **signature-based** (`'loadstring'`+`'dump'` literals) — renamed around trivially | 🟡 Medium | P3 | Defense-in-depth only |
| **L1** | `/v9/init` envelope key = global `HMAC(BS_SECRET,'bsdata-master-v1')` → bsdata-HMAC + init-envelope prove only "has the loader" | 🔵 Low | P3 | Design note |
| **L2** | Minor info/hygiene (non-prod HWID logging, `error('bs-dataerr')` fingerprint, signature heuristics) | 🔵 Low | P3 | Cheap |

**Do-NOT-regress (already strong):** §6.

---

## 2. Architecture recap (so this doc stands alone)

```
USER pastes:  getgenv().script_key = "XXXX…32"           (whitelist scripts)
USER runs:    loadstring(game:HttpGet(".../scripts/v4/loaders/<uuid>.lua"))()
                       │
                       ▼
[v4.loader_serve]  serves a per-request BOOTSTRAP (build_bootstrap) that:
   • sets _bsdata0 globals (seed, verifiers, s/gyj preload tokens+keys, HMAC@slot21…)
   • loadstrings the Luraph-obfuscated MAIN loader (loader.template.lua → .luau)
                       │
                       ▼
[loader.template.lua  bootstrapper.run]  pipeline:
   __validate_bsdata    HMAC-verify _bsdata0 slots 1..20 vs slot 21
   __resolve_user_key   read+consume `script_key` global (multi-env)
   __anti_tamper_gate   ~70 hook/behaviour probes (NOT oth.hook)
   __sync_nodes         /server/sync → pick regional node, clock offset
   __cdn_preload        GET /api/v9/pl  → ctx.cdn_blob  (AK1(obf_blob, cdn_key))
   __auth_init          GET /api/v9/auth/init?t=&k=  → session_token + envelope_key
   __build_session_info encrypt session.info, build auth_token
   __auth_start         GET /api/v9/auth/start/<sid> → ctx.cdn_key, ws_token, m(arker)
   __execute_script     ak1.decrypt_b64(cdn_blob,cdn_key) → loadstring → pcall(fn,cdn_key)
   __setup_heartbeat    WS primary / HTTP fallback, external-kick detect
```

Two crypto layers wrap every request: **AK1** (custom stream cipher, key = user_key) on
the outside, **envelope** (HMAC-SHA256 over `body|ts|nonce`, key from `BOOTSTRAP_SECRET`)
inside. Scripts live in R2 **obfuscated-only**.

The important realisation: **all of the above protects *getting* the script. Almost none
of it protects the script *after* it is decrypted in `__execute_script`.** That asymmetry
is C1.

---

## 3. Part A — How the system / whitelist / preload gets breached (client side)

### 🔴 C1 — Delivered script is self-contained → dump once, redistribute forever
**Severity Critical · Priority P0 · the headline finding (also answers Question 2).**

**Mechanism (chain of verified facts):**

1. **At rest it's obfuscated-only, but static.** `luraph.ts:obfuscate_and_store` uploads
   only the Luraph blob (raw/wrapped never persisted) — good. But the blob is
   **byte-identical for every user and every execution** until the owner re-uploads
   (`wrap_script.ts:1-17`, "wrap-once … static blob per script").

2. **The wrapper is a client-side anti-hook gate with no server tie.**
   `wrap_script.ts:217-307`. Layers L1–L12 detect executor hooks. The "auth gate" L13/L15
   (`wrap_script.ts:300-306`) is literally:
   ```lua
   if type(_arg) ~= 'string' or #_arg ~= 32 then K() end
   if not match(_arg, '^[0-9a-f]+$') then K() end
   ```
   It asserts the single vararg *looks like* a cdn_key. **No HTTP call, no session check,
   no key check, no secret.** Header comment line 3-4: *"cdn_key validation is now implicit
   via AK1 — if the cdn_key is wrong, AK1 decrypt produces garbage."*

3. **The one thing that *could* bind it to the server is dead.** `cdn_marker`
   (`_derive_cdn_marker = HMAC(BS_SECRET,'wrap:'+cdn_key+':'+script_uuid)`) is shipped to
   the loader (`v9.auth_start.controller.ts:396`, field `m`) and stashed onto
   `session.info.cdn_marker` (`loader.template.lua:3626-3628`) — but **nothing validates
   it.** `wrap_script.ts:22-40` says plainly: *"wrap_script_static no longer validates the
   marker."*

4. **Decryption hands back plain runnable Lua.** `__execute_script`
   (`loader.template.lua:3672`): `ak1.decrypt_b64(cdn_blob, cdn_key)` → obfuscated Lua
   string → `loadstring(...)` (3687) → `pcall(fn, cdn_key)` (3744).

**PoC (conceptual — confirms the class, not a weaponised tool):**
1. On any executor, run the script you legitimately paid for.
2. Capture the decrypted source — easiest at the `loadstring` boundary (see H1) or via a
   `getgc` string-scan during the decrypt window.
3. Save it. Re-host as `loadstring(dumped_source)("00000000000000000000000000000000")`.
4. The wrapper's gate sees a 32-char lowercase-hex vararg → passes. Most user scripts
   never read the injected `cdn_key`, so the body runs. **No key, no loader, no `/init`,
   no server, indefinitely.** Even un-deobfuscated, the Luraph blob executes as-is.

**Why Critical:** for a paid anti-leak product, "dump once → redistribute forever" *is*
the threat customers pay to stop. Everything else in the stack is in service of this, and
this is wide open.

**Why only *partially* fixable:** client execution is ultimately defeatable. The realistic
goal — and the documented gap vs Luarmor (`skills/10-luarmor-reference.md`;
`memory/project_lua_aegis_loader_hardening`: *"we're WEAKER on session math binding …
their session_fn_a/b/c make offline replay impossible — we don't have this"*) — is to make
the dumped blob **inert without a live authenticated session.**

#### Fix C1.a **[DESIGN]** — Session-math binding (the real fix, Luarmor parity)
Make the served script *depend on values it can only get from a live `/start`*, so a
dumped copy computes garbage offline.

- At `/v9/auth/start`, derive a small set of session constants from the live session and
  the bsdata verifiers, e.g.
  ```ts
  // v9.auth_start.controller.ts (sketch)
  const sb = session_math(session_id, body.sd, body.va, body.vb, __bs_secret)
  // sb = { a:number, b:number, c:number }  — HMAC-derived, per session
  ```
  Return them inside the **envelope** (not AK1-only).
- The **wrapper** (`wrap_script_static`) injects them into the user-script env *and* uses
  them as the de-XOR / arithmetic basis for a handful of the script's own real constants
  (string offsets, jump tables) — i.e. the obfuscator must weave `a/b/c` into the body, not
  just expose them. Without correct `a/b/c`, the script mis-decodes its own literals and
  errors out.
- Result: a dumped blob with a hardcoded/guessed arg yields wrong constants → broken
  script. To run it you need a *fresh* `/start` → a valid key + HWID + un-banned session.

This is non-trivial (it touches the obfuscation step + wrapper + start controller). Treat
as a project, not a patch — but it's the single highest-leverage change in this doc.

#### Fix C1.b **[DROP-IN, interim]** — Revive `cdn_marker` as a runtime gate
Cheaper stop-gap that raises the skid floor immediately: make the wrapper actually verify a
server-bound marker that requires liveness, instead of shipping it unused.

```lua
-- wrap_script.ts  — add inside the generated header, AFTER the existing L15 auth gate.
-- MRK = a new random ident; the loader must place the server's `m` (cdn_marker) into the
-- script env under a known injection slot (e.g. getgenv().__aegis_m at __execute_script).
-- The wrapper recomputes the binding shape and refuses to run if it's absent/short.
local ${MRK} = (type(getgenv)=='function' and getgenv().__aegis_m) or nil
if ${T_}(${MRK}) ~= 'string' or #${MRK} ~= 64 or not ${SMATCH}(${MRK}, '^[0-9a-f]+$') then ${K}() end
```
And in `__execute_script` (`loader.template.lua`, just before line 3687 `loadstring`):
```lua
-- expose server marker so the wrapper can gate on it; cleared right after pcall.
pcall(function() getgenv().__aegis_m = ctx.cdn_marker end)
```
> This alone does **not** stop a determined reverser (they can set `__aegis_m` to any
> 64-hex string), but it (a) re-arms an existing dead defense, (b) breaks naive
> `loadstring(dumped)("0"*32)` redistribution, and (c) is the natural hook point to later
> upgrade into a real HMAC check once C1.a lands. **Best used as the bridge to C1.a.**

---

### 🟠 H1 — `loadstring` dump via `oth.hook` is undetected at the decrypt boundary
**Severity High · Priority P0/P1 · this is the capture primitive that feeds C1.**

**Mechanism.** The decrypt→`loadstring`→GC window (`loader.template.lua:3672-3712`) is well
guarded *against `hookfunction`-style hooks*:
- pre-exec `__sealed_gated_anti_tamper()` (3651),
- `__sealed_gated_unhook_loaders()` (3683) — `restorefunction(loadstring)`,
- immediate `collectgarbage('collect')` (3697),
- a ≤2-frame yield check (`__sealed_frame_snapshot`, 3702-3711),
- `newcclosure`-wrap of the compiled fn (3726).

Three gaps:

1. **`oth.hook` is the documented evasion and is intentionally not detected.** The
   loadstring-hook suite (`1760-1996`) checks `isfunctionhooked`, `getconstants`,
   `getupvalues`, `getinfo`, `getfenv` compare, `getmetatable`, getgc fingerprints — all of
   which `oth.hook` is *designed to slip past* (it runs the hook body on an isolated thread).
   `memory/project_lua_aegis_loader_hardening` confirms this is a deliberate omission
   ("can't ban presence of `oth` without banning every Potassium user").
2. **Line 3687 uses the *global* `loadstring`** (not the early `stdlib.loadstring`
   snapshot) on purpose, so `unhook_loaders` can act on it — but that also makes it the
   single cleanest hook target in the whole loader.
3. **The frame-gap check only catches *yielding* dumps** (cross-coroutine `getgc` forces
   the scheduler to advance). A synchronous, same-frame `oth`-hook on `loadstring` captures
   the source argument and advances **0 frames** → passes.

**PoC (conceptual):** `oth.hook(loadstring, function(src) writefile("dump.lua", src); return oth.get_root_callback()(src) end)` installed before the loader's pre-exec sweep
runs on its own thread → `isfunctionhooked(loadstring)` stays `false`, `getinfo` unchanged,
0 frames elapse → loader compiles and runs normally while the source is written to disk.

**Why High:** it's the realistic, low-skill capture step that makes C1 a copy-paste attack.

#### Fix H1 **[DROP-IN]** — oth-thread awareness + compile-context check
Add an oth/thread probe to the pre-exec sweep and at the boundary. Resolve `oth` and
`isourthread` once into sealed upvalues near the other `exec_api` resolves (~`loader.template.lua:387-401`), then:
```lua
-- inside __execute_script, just before line 3687 loadstring(...)
do
  local oth = rawget(_G, 'oth')
  if type(oth) == 'table' and type(oth.is_hook_thread) == 'function' then
    local __ok, __inhook = stdlib.pcall(oth.is_hook_thread)
    if __ok and __inhook then            -- compile is running inside an oth hook thread
      lua_aegis.bootstrapper.__send_tamper_report(5, ctx.user_key)
      lua_aegis.security.crash_after(1.5)
      __sealed_kick_by_key('anti_tamper')
      return false
    end
  end
  -- also assert the global loadstring still equals the early sealed snapshot AFTER unhook
  if not stdlib.rawequal(loadstring, stdlib.loadstring) then
    -- a re-hook landed between unhook_loaders and here
    lua_aegis.bootstrapper.__send_tamper_report(5, ctx.user_key)
    __sealed_kick_by_key('anti_tamper') ; return false
  end
end
```
**Stronger (defense-in-depth):** compile through the *sealed* `stdlib.loadstring` captured
at chunk top (line 359) and additionally verify the returned chunk's `debug.getinfo(fn,'S').source`
is the expected `[string "..."]` shape (an `oth` proxy that re-`loadstring`s under the hood
leaves a fingerprint here). Accept that a kernel-level executor can still win — the target
is the 95% who use stock `oth.hook` dumpers.

---

### Preload path — context
`/api/v9/pl` (`v9.preload.controller.ts`) needs valid `s` + `gyj` tokens minted from
`BOOTSTRAP_SECRET` (carried in bsdata 17/18/19/20). It returns
`ak1_encrypt_b64(obfuscated_blob, cdn_key)` — inert without `cdn_key` (only learned at
`/start`). `/api/v9/script/:session_id` serves the **same** blob but is session-bound
(ip+hwid, `v9.script_serve.controller.ts:89-98`). Both are obfuscated-only. So the preload
endpoint itself is **not** the weak link for whitelist scripts — the weak link is what the
loader does *after* it holds blob+key (C1/H1). The FFA case is different → **H3**.

---

## 4. Part B — How keycheck is bypassed WITHOUT the loader

> **Honest summary:** the *server-side* keycheck is hard to bypass head-on. You bypass it
> by **not needing it** — run a dumped self-contained blob (C1), or exploit FFA where there
> is no key (H3).

**Why you can't just forge `/init`:** `v9.auth_init.controller.ts` requires a real
`user_key` that `resolve_key` maps to a whitelisted user (`:266`) **and** an executor
fingerprint header that hashes to the bound HWID (`:218-264`). The `/init` envelope key is
a *global* baked into every loader (→ L1), so a valid envelope proves only "I have the
public loader," not identity. Net: no key + HWID, no `/init`. Good.

So the two real "no-loader" routes are **C1** (covered above — the dominant one) and:

### 🟠 H3 — Static FFA `cdn_key` + de-guarded `/api/v9/pl`
**Severity High · Priority P1.**

**Mechanism.**
- `derive_ffa_cdn_key(script_uuid, secret) = HMAC(BS_SECRET,'ffa:'+uuid).slice(0,32)`
  (`derive_key.ts`) — **constant forever** per FFA script; never rotates.
- FFA scripts require **no key**: the loader fabricates a random one
  (`loader.template.lua:3211-3219`).
- `/api/v9/pl` **removed its replay guard** (`v9.preload.controller.ts:117-122`, *"REPLAY
  GUARD REMOVED"*) and has **no rate limit** (it's a public-paths route in `middleware.ts`).

**PoC (conceptual):**
1. For an FFA script, run it once and read `ctx.cdn_key` from `/start` (or derive it if
   `BOOTSTRAP_SECRET` ever leaks — then *every* FFA script at once).
2. Keep a captured `s`+`gyj` token pair (valid for `__bootstrap_ttl_s`) and re-`GET
   /api/v9/pl` as often as you like — no rate limit, no replay block.
3. Decrypt the (static) blob with the (static) FFA `cdn_key` offline. The key never
   changes, so this works indefinitely across re-uploads-that-don't-change-the-key.

**Why High:** turns FFA delivery into an open CDN for anyone who saw the key once; couples
with a `BOOTSTRAP_SECRET` leak (M1) into a total FFA compromise.

#### Fix H3.a **[DROP-IN]** — rotate FFA key on (re)build
Bind the FFA key to a per-script build token that changes whenever the script is
re-obfuscated. Both `/pl` and `/start` already read `script_row`, so both can read a new
`script_row.obf_build` (or reuse `updated_at` / the obfuscation timestamp).
```ts
// core/crypto/derive_key.ts
export function derive_ffa_cdn_key(script_uuid: string, secret: string, build_tag: string): string {
  return createHmac('sha256', secret)
    .update('ffa:' + script_uuid + ':' + build_tag)   // build_tag rotates per re-upload
    .digest('hex').slice(0, 32)
}
```
Update both call sites to pass the same tag:
```ts
// v9.preload.controller.ts  (~line 146)
cdn_key = derive_ffa_cdn_key(script_uuid, __secret, String(script_row.obf_build ?? script_row.updated_at))
// v9.auth_start.controller.ts (~lines 137, 303) — same build_tag source
```
> A captured FFA key now dies the next time the owner re-uploads. To rotate on demand, add a
> nullable `obf_build` column and bump it on a "rotate key" admin action.

#### Fix H3.b **[DROP-IN]** — coarse per-IP rate gate on `/pl`
The original per-(uuid,seed) nonce broke because the 5-min bootstrap cache shares one seed
(`v4.loader_serve.controller.ts:27-29`). A **per-IP** limiter doesn't have that problem:
```ts
// top of handle_v9_preload, after computing ip:
import { rate_limit } from '@core/security/rateLimit'
const __rl = await rate_limit(`pl:${ip}`, { window_ms: 60_000, max: 120 })
if (!__rl.ok) return v9_rate_limited({})   // reuse the '! rate_limit' 429 body
```
> 120/min/IP is generous for legitimate re-execs but kills bulk blob-scraping from one host.
> Keep the success audit (`cdn.preload.serve`) — alarm on duplicate-seed serves.

---

### 🟠 H2 — `script_key` plaintext-global exfil window
**Severity High · Priority P1.**

**Mechanism.** Whitelist scripts authenticate with a key the user pastes as a **global**
`script_key`. `__resolve_user_key` (`loader.template.lua:3126-3247`) reads it from `_G` →
`getfenv(0/1)` → `getrenv()` → `getsenv()`, then `rawset(..., 'script_key', nil)` everywhere
(3177-3183). Problems:

1. **Anything that runs before the loader, or hooks `_G`'s `__index`/`rawget`, reads the
   plaintext key** before it's nilled. A malicious free model / plugin / another paid script
   the victim runs first can scrape it. (Inherent to the paste-a-global pattern.)
2. **The OUTDATED_LOADER auto-heal path re-plants the key in the clear.**
   `loader.template.lua:3382-3389` does `rawset(_G,'script_key',user_key)` +
   `getrenv` + `getsenv` before re-running the fresh loader. The code itself flags *"there's
   a ~milliseconds window where script_key is plaintext-global again, which a sibling script
   could exfil."*
3. `__send_tamper_report` also reads the global `script_key` (`2813`).

**Impact.** Stolen key → attacker can attempt auth as the victim. Bounded by HWID binding
(a different machine trips the mismatch kick, `v9.auth_init.controller.ts:386-400`) — but
first-use binding (`key_row.hwid === null`) and HWID-reset flows leave a window, and a stolen
key is still a real customer loss + support burden.

#### Fix H2.a **[DROP-IN]** — kill the OUTDATED_LOADER re-plant
Auto-heal is a nicety; re-exposing the key for it is not worth it. Re-fetch the fresh loader
**without** re-planting, and if the fresh loader can't see the key, fall back to a clean
"please re-execute" kick (the original behaviour the user expects on a version bump):
```lua
-- loader.template.lua  __auth_init, replace the re-plant block (3382-3397) with:
if __error_message:find('OUTDATED_LOADER', 1, true) then
    -- do NOT rawset script_key back into any env. just tell the user to re-run; the
    -- fresh loadstring snippet they paste already carries their key paste.
    __sealed_kick_by_key('outdated_loader')
    return false
end
```
> Trade auto-heal convenience for closing a self-inflicted plaintext window. OUTDATED_LOADER
> only fires on a fresh-deploy mismatch, so the UX hit is rare.

#### Fix H2.b **[NOTE]** — document the inherent risk
The base exfil (sibling script reading the global before the loader runs) cannot be fully
fixed while the product UX is "paste your key as a global." Options to *reduce* it later:
deliver the key via the personalized-loader query param (`?key=` in the loader URL, baked
into the entry point) instead of a user-typed global, or a short-lived device-link handshake.
Put this in the threat-model doc so it's a known, accepted residual — not a surprise.

---

## 5. Part C — Other findings (/security-review)

### 🟡 M1 — `BOOTSTRAP_SECRET` is a single global master, no rotation
**Severity Medium · Priority P2.** One secret feeds: `/init` envelope key
(`'bsdata-master-v1'`), per-session envelope keys (`derive_envelope_key`), `cdn_key` +
FFA `cdn_key`, the bsdata HMAC, and the `sd/va/vb` verifiers. `env.ts` correctly refuses
weak/short values in prod (`__enforce_strong_secret`, `__known_weak_secrets`) — but there's
**one** key behind every cryptographic boundary and **no rotation path**. A single leak
(git, log, VPS disk, a dev-built artifact — see `memory/feedback_obfuscate_on_vps_only`)
collapses confidentiality + integrity + all anti-leak simultaneously, and you can't rotate
without breaking every live loader.

#### Fix M1 **[DESIGN]** — namespace + plan rotation
- Derive **purpose- and version-scoped** subkeys instead of using the master directly:
  ```ts
  const k_env_v2  = createHmac('sha256', BOOTSTRAP_SECRET).update('env:v2').digest()
  const k_cdn_v2  = createHmac('sha256', BOOTSTRAP_SECRET).update('cdn:v2').digest()
  // version suffix lets you bump one purpose without touching others
  ```
- Support a **dual-key window**: read accepts `{current, previous}`, write uses `current`.
  Loaders carry a key-version byte in bsdata so the server knows which to verify against.
- Add a runbook entry: "rotate BOOTSTRAP_SECRET" = bump version → deploy → `build-loader`
  on VPS (per `memory/feedback_loader_update_workflow`) → retire previous after TTL.

### 🟡 M2 — AK1 integrity is unkeyed → AK1-only fields are forgeable
**Severity Medium · Priority P2.** AK1 (`ak1.ts`) is a custom RC4-like stream cipher; its
16-bit checksum is a rolling XOR over a **public** s-box (`'01379EGIJOQTabkl'` + `sbox_seed`,
both shipped in the loader) — **not a keyed MAC**. Real integrity comes from the envelope
HMAC *inside* the AK1 frame, which is fine **where the envelope is used**. But two inputs are
**AK1-only, no envelope**:
- the `i=` `encrypted_session_info` at `/start` (`v9.auth_start.controller.ts:119, 235-237`),
- WebSocket frames (`loader.template.lua:3931`, `3950`, `4155-4158`).

The key holder (the legitimate user) can therefore forge their own `session_info`
(`uid`/`executor`/`device`/`pid`). Concretely, the `/start` pre-flight reads
`session_info.uid` for `rbx_account_limit` (`v9.auth_start.controller.ts:243-258`) — a user
can rotate a fake `uid` each run to **evade the Roblox-account cap**, and can spoof the
`executor`/`region` recorded in exec-log webhooks + binding.

**Why only Medium:** today these are the *user's own* metadata, so the blast radius is
self-limited (cap evasion, log pollution). The real risk is **latent**: the pattern
"AK1-decrypt and trust the JSON" will eventually get copied to an endpoint where it matters.

#### Fix M2 **[DROP-IN]** — envelope-wrap session_info, treat AK1-only as untrusted
Carry `session_info` inside the same envelope the rest of `/start` uses, instead of a bare
AK1 blob:
```ts
// loader side (__build_session_info): seal then AK1, same as auth_token
local __si_env = lua_aegis.envelope.seal(lua_aegis.session.info, ctx.session_envelope_key)
ctx.encrypted_session_info = lua_aegis.ak1.encrypt(__si_env, user_key)
```
```ts
// v9.auth_start.controller.ts: open_v9 instead of ak1_decrypt+JSON.parse
const __si = i ? envelope.open_v9<Record<string, unknown>>(ak1.ak1_decrypt(i, session.key) ?? '', envelope_key) : null
const session_info = __si?.ok ? __si.body : null   // forged/missing → null, not trusted
```
> Until then, **treat every field derived from `i=` and from WS frames as user-controlled.**
> Don't gate anything security-relevant on them. For WS, the `ping/pong/kick/message` types
> are already low-stakes; just never add an authz decision keyed off a WS payload.

### 🟡 M3 — No live anti-tamper after execution starts
**Severity Medium · Priority P2/P3.** By explicit design
(`loader.template.lua:4105-4110`) anti-tamper covers only up to + including the
`loadstring`; once the user script runs, nothing re-checks. This is a *defensible* choice
(the running script legitimately installs its own hooks; a live 5s sweep would
false-positive on the script's own runtime — see `memory` notes on removed metamethod
probes). The residual: the **running** script's constants/upvalues are protected only by
the one-shot `newcclosure` wrap (`3726`), which **no-ops on executors without
`newcclosure`**.

#### Fix M3 **[NOTE]** — accept, don't add a naive sweep
Adding live anti-tamper here historically caused false positives (documented). Leave it.
The right lever is C1.a (session binding) — if the *constants* are session-derived, dumping
them post-load is worth less. Optionally, on executors lacking `newcclosure`, downgrade
gracefully (already does) but log it so you can see how much of your base is unprotected.

### 🟡 M4 — `getgc` dump-token scan is signature-based
**Severity Medium · Priority P3.** The anti_tamper getgc pass (~`1963-1981`) flags closures
whose constants contain the literal strings `'loadstring'` + `'dump'`/`'writefile'`. A
dumper that renames locals or avoids those literals (e.g. builds `"write".."file"` at
runtime, or uses `appendfile`) walks straight past it. **Keep it as defense-in-depth but do
not count it as protection** — and don't expand it into a bigger signature list (cat-and-mouse
with negligible payoff). The durable answer is again C1.

### 🔵 L1 — `/v9/init` envelope key is a global baked into every loader
**Severity Low · Priority P3.** `HMAC(BS_SECRET,'bsdata-master-v1')` is identical in every
artifact (`v9.auth_init.controller.ts:158-159`). So the bsdata-HMAC and `/init`-envelope
"integrity" layers genuinely prove only *"possesses the public loader"* — which is everyone.
This is **not a breach** (key-resolve + HWID still gate identity), but the layered crypto
provides **less assurance than its structure implies**. Worth one sentence in the
threat-model doc so nobody over-trusts "the envelope is signed." Pairs with M1 (per-build
namespacing would let this key vary per build).

### 🔵 L2 — minor info / hygiene
- `v9.auth_init.controller.ts:389-396` logs raw HWID hashes + fingerprint inputs when
  `NODE_ENV !== 'production'`. Ensure every public-facing box is `production` (it is — but a
  staging deploy on a reachable host would leak). **[NOTE]**
- `__validate_bsdata` raises `error('bs-dataerr')` before the kick (`3049`) — harmless, but
  it's a small static fingerprint an analyst can grep the obfuscated loader for. Low. **[NOTE]**
- Generic-401 collapse (`_v9_envelope.ts:64`, `'! auth error - 认证出问题了'`) is good
  anti-enumeration. Confirm no length/timing oracle distinguishes "key exists" vs "invalid"
  (init does a DB resolve on both paths → looks balanced). **[NOTE]**

---

## 6. Strong defenses — explicitly DO NOT regress

These are correct and earned; a refactor that breaks any of them is a security regression:

- **Envelope HMAC** compared with `timingSafeEqual` over decoded bytes (`envelope.ts`),
  **single-use nonce** (Redis `SET … NX EX` + PG fallback) with **scope isolation**
  (`init|start|heartbeat|preload`) and a ±60s ts window (`nonce_store.ts`, `_v9_envelope.ts:333-377`).
- **Session (ip_hash, hwid_hash) binding** with `force_expire` + **permanent ban** on HWID
  mismatch (`v9.heartbeat.controller.ts:122-130`); IP-roam is audit-only (correct).
- **M-6** strict heartbeat `hwid` shape (`hex64` or `ffa` only, `v9.heartbeat:91-98`).
- **M-7** tamper branch gated behind *binding-proven* so a stolen key can't DoS-ban the
  owner (`v9.auth_init.controller.ts:407-438`).
- **Sealed `dev_mode` + `base_url`** chunk-upvalues (anti in-process MITM,
  `loader.template.lua:158-186`); `__sync_nodes` host-suffix gate (`3002-3026`).
- **Obfuscated-only R2** + **generic-401 collapse** on preload/auth (anti-enumeration).
- **No-store CF triple** on every auth/serve response; `luaegisinit.luau` edge-cache is
  static + ETag-revalidated (safe — `memory/project_cf_loader_bootstrap_cache_restored`).
- **CSPRNG salt** (`crypto.random_byte`, GUID-entropy XOR math.random) + **thread-identity≥2
  gate** (`1664-1677`) — together they defend AK1 keystream-reuse, a genuinely sharp attack.
- **VULN-001** newcclosure-stub probe (`403-443`) + **VULN-002** isfunctionhooked self-check
  (`487-500`); `newcclosure`-wrapped step closures + `pcall` side-channel entry guard
  (`4282-4309`, `4386-4395`).

---

## 7. Prioritized remediation roadmap

| Order | Items | Effort | Payoff |
|-------|-------|--------|--------|
| **1. P0** | **C1.a session-math binding** (+ C1.b marker-revival as the bridge) and **H1 oth-thread/recheck** at the exec boundary | High (project) | Converts "dump once, run forever" → "needs a live session." The whole ballgame. |
| **2. P1** | **H3.a** rotate FFA key on build + **H3.b** per-IP gate on `/pl`; **H2.a** drop the OUTDATED_LOADER re-plant | Low | Closes the cheap, concrete server/loader holes today. |
| **3. P2** | **M2** envelope-wrap `session_info` (+ treat AK1-only as untrusted); **M1** namespace BOOTSTRAP_SECRET + design rotation | Medium | Removes latent forgery + single-point-of-failure. |
| **4. P3** | **L1/L2/M4** doc + hygiene; stop trusting getgc heuristics as protection | Trivial | Accurate posture, fewer foot-guns. |

### If you only do one thing
Ship **C1 (session-math binding)**. Every other finding is either downstream of it (H1, M3,
M4 all matter *because* the dumped artifact is valuable) or a contained server-side cleanup.
Binding is the documented gap vs Luarmor and the only change that alters the *economics* of
leaking your customers' scripts.

---

## 8. Loader-edit safety reminder (for when you implement)

Per `memory/feedback_loader_update_workflow` + `feedback_obfuscate_on_vps_only`: **any** edit
to `loader.template.lua` (even C1.b's few lines) requires `npm run build-loader` **on the
VPS** (never commit a dev-built `loader.obfuscated.luau` — it bakes a dev base_url and has
bricked every customer before), then commit → push → VPS `git pull` → `pm2 reload`. Bug-fix
edits to the template are allowed; refactors are not. Run `npm run loader-safe` after.

*— end of audit —*
