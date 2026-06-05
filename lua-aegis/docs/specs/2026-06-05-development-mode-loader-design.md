# Development Mode Loader — Design Spec

**Tanggal:** 2026-06-05
**Status:** Disetujui (brainstorming) — menunggu review spec sebelum implementation plan
**Scope:** `lua-aegis/` (Next.js app + loader template)

---

## Konteks

Operator butuh cara aman buat nge-debug loader di sesi **real** (executor beneran, auth flow v9 beneran) **tanpa nyentuh customer** — khususnya buat eksperimen setelan obfuscation Luraph (contoh kasus nyata: isu `INTENSE_VM`-freeze ~13s yang dulu susah di-reproduce karena cuma muncul di sesi real).

Saat ini yang ada cuma **testing mode**: global flag + scope `script_ids`/`key_ids`/operator + console verbose (loader buffer log → `POST /api/v9/tlog` → Redis → `/ws/exec-logs` → console di tab Loader). Testing mode cuma nentuin *siapa yang ngirim log* — dia **gak** ngebatasin siapa yang boleh ngejalanin loader, dan gak bisa nge-serve loader varian dengan obfuscation beda.

**Development mode** dibangun **di atas infra testing mode** (reuse config pattern + `/tlog` + console) dan nambahin: loader varian-dev yang di-obfuscate Luraph pakai **setelan custom dari modal**, **admin-only execution** via signed token, **AND-allowlist** (script + key + roblox-id), dan endpoint terpisah `luaegisdev.luau` yang **404 kalau dev mode mati**.

**Fokus utama: keamanan — loader dev jangan sampai bocor ke luar.**

---

## Konsep

Development mode = **harness admin-only**:
- Loader varian-dev di-obfuscate Luraph pakai opsi yang admin pilih di modal (full 13 opsi, dinamis).
- Di-scope ke **1 target**: script + key + roblox-id (AND-gate).
- **Full debug telemetry** ke console web (reuse `/tlog` + `/ws/exec-logs`).
- Di-serve cuma ke admin lewat signed token; mati → 404.

Tujuan: eksperimen obfuscation + debug behavior loader di sesi real tanpa ganggu customer dan tanpa risiko leak.

---

## Model keamanan (4 lapis sebelum source dev ke-serve)

Ini bagian inti. Empat lapis berlapis:

1. **Global dev flag.** Flag mati → `luaegisdev.luau` balikin **Next 404 asli** (gak bisa dibedain dari "route gak ada"). Ini juga **kill switch instan**: matiin dev mode = semua balik 404.
2. **Signed admin token.** Request wajib bawa `?t=<token>`.
   - `token = base64url(JSON{ discord_id, exp }) + "." + HMAC-SHA256-hex(derived_key, base64url_payload)`
   - `derived_key = HMAC-SHA256(BOOTSTRAP_SECRET, 'dev-loader-token-v1')` — niru pola `bsdata-master-v1` di `build_loader.ts`, **gak butuh env var baru**.
   - Verify: recompute HMAC + **constant-time compare**, cek `exp > now`, cek `discord_id === __OPERATOR_DISCORD_ID`.
   - Token gak ada / invalid / expired → **404** (bukan 403 — biar gak bocorin keberadaan route).
   - TTL **1 jam** (default disetujui).
3. **`no-store`.** Response `luaegisdev.luau` gak pernah ke-cache CF/browser. Pastiin path **gak** masuk `__LOADER_BOOTSTRAP_CACHEABLE` di `middleware.ts` (default udah `no-store` buat `/scripts/v4/*` selain 2 path bootstrap).
4. **AND-allowlist + admin re-check di `auth_init`.** Lapis kedua di level auth: sesi dev cuma lolos kalau `discord_id === operator` **DAN** `script_uuid ∈ script_ids` **DAN** `key_id ∈ key_ids` **DAN** `roblox_userid ∈ roblox_ids`. Gagal salah satu → refuse.

**Catatan batas:**
- **roblox-id = soft-filter** (client-supplied lewat `LocalPlayer.UserId`, bisa di-spoof) — sengaja **bukan** boundary utama. Boundary utama = signed token (lapis 2). roblox-id cuma lapis tambahan.
- Artifact dev (`loader.dev.obfuscated.luau`) **gitignored**, build **di VPS doang** (sama alasan kayak `loader.obfuscated.luau` — dev-built bakal bake base_url lokal).
- Walau URL `luaegisdev.luau` bocor, tanpa token valid + dev flag nyala = tetep 404.

---

## Arsitektur per komponen

### 1. Config — `core/cache/loader_dev.ts` (modul baru)
Niru pola `core/cache/loader_testing.ts` (get/set + in-memory cache TTL + Redis). Key Redis `loader:dev:config`:

```ts
interface loader_dev_config {
  enabled       : boolean
  roblox_ids    : string[]   // roblox UserId (string), kosong = allow any
  script_ids    : string[]   // script UUID (dari dropdown), kosong = refuse
  key_ids       : string[]   // key id, kosong = refuse
  luraph_options: Record<string, string | boolean>  // opsi custom buat dev build
  dev_build_ts ?: number     // stamp build dev terakhir
}
```
Helper: `get_dev_config()`, `set_dev_config(patch)`, `is_dev_session_allowed({ discord_id, script_id, key_id, roblox_id })` (AND-gate + aturan empty-list).

Console/tlog/ws **reuse** dari `exec_log.ts` + testing mode — **gak diduplikasi**. Entry dev di-tag biar bisa difilter di console (mis. `tag` prefix `dev:`).

### 2. Token mint + verify — `core/auth/dev_loader_token.ts` (modul baru)
- `mint_dev_token(discord_id): string` — TTL 1 jam.
- `verify_dev_token(token): { ok: true, discord_id } | { ok: false }` — constant-time compare, cek exp + operator.
- Dipakai: action `dev-token` (mint, operator-gated) + route `luaegisdev.luau` (verify).

### 3. Serve endpoint — `app/scripts/v4/req/luaegisdev.luau/route.ts` (route baru)
Urutan (fail-closed):
1. `is_dev_enabled()` (dari `loader_dev` config) false → **404**.
2. `verify_dev_token(?t=)` gagal → **404**.
3. Lolos → baca `core/loader/loader.dev.obfuscated.luau`, substitusi placeholder (`__AEGIS_BASE_URL__` / HMAC / version) **reuse `__substitute` + `load_loader_src` pattern dari `luaegisinit.luau/route.ts`**, balikin `text/plain; charset=utf-8` + `Cache-Control: no-store`.
4. Artifact belum ada → **404** (status build ditampilin di dashboard, bukan di response).

Snippet dev (dari dashboard): `loadstring(game:HttpGet("https://loader.luaegis.net/scripts/v4/loaders/<script_id>.lua?dev=1&t=<token>"))("<key>")`.
- `v4.loader_serve.controller.ts`: kalau `dev=1` + token valid + dev nyala → bootstrap yang di-serve narik init-module dari `/scripts/v4/req/luaegisdev.luau?t=<token>` (ganti `luaegisinit.luau`). Selain itu → normal / 404 bagian dev-nya. (wiring exact = detail plan)

### 4. Dev build pipeline — `scripts/build_loader.ts` + controller
- `build_loader.ts` terima flag `--dev`: baca `LURAPH_OPTIONS` (di-inject controller), build, tulis ke artifact **terpisah** `core/loader/loader.dev.obfuscated.luau` (gitignored), **tanpa** pending/promote (langsung live buat dev), **gak** nyampur `manifest.json` prod. Reuse `obfuscate_lua()` + `__resolve_options()` (udah merge `LURAPH_OPTIONS` env). Tetep substitusi placeholder + strip atribusi Luraph + prepend branding.
- Controller action baru `dev-build` (operator-gated) di `v3.loader.controller.ts`: baca `luraph_options` dari `loader_dev` config → spawn `npx tsx scripts/build_loader.ts --dev` dengan `env: { ...process.env, LURAPH_OPTIONS: JSON.stringify(opts) }` → 202. Niru persis pola action `rebuild` yang udah ada.
- **`assert_loader_safe.ts`:** dev build pakai template yang sama (field `dev_mode` template tetep OFF — debug dev di-arm runtime, bukan via field template), jadi guard strict prod **gak ke-trip**. Dev build path gak lewat prebuild guard (di-trigger manual dari dashboard, bukan `npm run build`).

### 5. Modal Luraph (full options, dinamis)
- Endpoint operator baru `GET /api/v3/sync/loader/luraph-nodes` → proxy `client.getNodes()` (reuse client `core/loader/luraph.ts`) → balikin `{ options, recommendedId }` (surface live). Referensi: `scripts/inspect_luraph_node.ts` (read-only dumper yang udah ada).
- Modal (HeroUI `AppModal`): render **dinamis** dari option surface:
  - `type: DROPDOWN` → `Select` (value = string `choices` apa adanya, mis. `"Lua 5.1"`, `"Level 2"`).
  - `type: CHECKBOX` → `Switch`.
  - `tier: PREMIUM_ONLY` → badge **Premium** (Chip) di 2 opsi (`INTENSE_VM_STRUCTURE`, `VM_COMPRESSION`).
  - **Dependencies**: auto-disable opsi yang parent-nya gak kepenuhin (mis. `ENABLE_COMPATIBILITY_MODE` cuma aktif kalau `TARGET_VERSION === "Roblox"`).
  - `TARGET_VERSION` wajib (required).
  - Prefill dari `__default_options` (set kerja yang verified di `luraph.ts`) + config tersimpan.
- Save → action `dev-config` ({ luraph_options }). Pakai `enforceSettings=false` (udah default) biar subset aman.

### 6. Loader template — `core/loader/loader.template.lua` (→ wajib `build-loader` di VPS)
- Tambah `LocalPlayer.UserId` ke payload `auth_init` (field baru, mis. `ru`, **data-only**) buat allowlist roblox-id.
- Arming dev verbose: kalau auth response `__dev_mode === true` → nyalain emisi penuh (reuse `__emit_test` / `__arm_testing` di L1239-1280) + tambah emit point di tahap penting (`init`/`start`/`heartbeat`/`script_serve`/anti-tamper/error). Field `dev_mode` template tetep **OFF**.
- **Mandatory** (per workflow loader): `npm run build-loader` di VPS abis edit template → commit → VPS pull → reload. Plus dev artifact di-rebuild dari dashboard.

### 7. Gate di `v9.auth_init` — `controller/v9/v9.auth_init.controller.ts`
- Deteksi sesi dev (loader dev kirim marker, mis. `dev=1` di payload / tanda dari bootstrap dev). 
- Kalau dev: resolve `discord_id` (udah ada), `key_id` (dari `resolve_key`), `script_uuid` (dari `p`), `roblox_userid` (dari `ru`) → panggil `loader_dev.is_dev_session_allowed(...)`. Lolos → response `__dev_mode = true` (loader arm verbose). Gagal → refuse (kick rapih, bukan bocorin alasan detail). Ini lapis #4 keamanan.

### 8. UI — `app/(dashboard)/sync/loader/page.tsx`
Rename card "Testing mode" → **"Development mode"**, isi:
- Toggle `enabled`.
- **Script dropdown** (ganti input koma `script_ids`) — list dari script milik operator.
- **roblox-id allowlist** (input).
- **key allowlist** (input).
- Tombol **"Luraph settings"** → modal §5.
- Tombol **"Build dev loader"** (action `dev-build`) + status build (`dev_build_ts`).
- Tombol **"Generate dev loader"** (action `dev-token`) → tampil **snippet dev** + copy (pakai `copy_to_clipboard()` helper yang ada, fallback execCommand).
- Console (Card 3) tetep — sekarang nampung telemetry dev (filter tag `dev:`).
Ikut aturan repo: HeroUI, `@solar-icons/react`, no-uppercase, copy English, response v3 lewat `ok/msg/err_response`.

---

## Reuse map (jangan bikin baru)
| Butuh | Pakai yang ada |
|---|---|
| Operator gate | `__OPERATOR_DISCORD_ID` (`lib/constants.ts`) + pola `__operator_gate` (`v3.loader.controller.ts`) |
| Config pattern | `core/cache/loader_testing.ts` (niru struktur) |
| Console / telemetry | `core/cache/exec_log.ts` (`record_test`/`read_test`), `/api/v9/tlog`, `/ws/exec-logs` |
| Luraph client + opsi | `core/loader/luraph.ts` (`obfuscate_lua`, `__resolve_options`, `__default_options`, `getNodes`) |
| Build flow | `scripts/build_loader.ts`, `core/loader/loader_builds.ts` |
| Substitusi + serve `.luau` | `app/scripts/v4/req/luaegisinit.luau/route.ts`, `core/cache/loader_src_cache.ts` |
| Secret derive | pola `HMAC(BOOTSTRAP_SECRET, '<label>')` di `build_loader.ts` |
| Copy button | `copy_to_clipboard()` helper (fallback) |
| Modal/Select/Switch/Chip | `@hui-component/*` |

---

## Keputusan & default (disetujui)
- **Relasi ke testing mode:** evolve / reuse infra, tampil sebagai "Development".
- **Execution model:** dashboard snippet + signed token (admin-only).
- **Allowlist:** AND-gate (script ∧ key ∧ roblox-id). `script_ids`/`key_ids` kosong → **refuse**; `roblox_ids` kosong → **allow any**.
- **roblox-id:** dimasukin (terima rebuild loader); posisinya soft-filter.
- **Source dev:** obfuscated (B) dengan **setelan Luraph custom** via modal.
- **TTL token:** 1 jam.
- **Secret:** derive dari `BOOTSTRAP_SECRET` (gak ada env baru).

## Non-goals (di luar scope)
- Role system multi-admin (admin = `__OPERATOR_DISCORD_ID` aja).
- Pending/promote buat dev artifact (dev = langsung live, throwaway).
- roblox-id sebagai hard security boundary.
- Ngutak-ngatik perilaku testing mode yang udah ada (cuma reuse + rename card).

## Risiko & mitigasi
| Risiko | Mitigasi |
|---|---|
| Loader dev bocor ke luar | 4 lapis: flag→404, token→404, no-store, AND-allowlist. Kill switch instan. |
| Dev build pakai setelan Luraph lemah → source gampang dianalisis kalau bocor | Tetep di belakang token+flag+allowlist+no-store; artifact gitignored; build VPS-only. |
| roblox-id di-spoof | Disebut eksplisit sebagai soft-filter; boundary utama = token. |
| Luraph build lama (~60-120s) / cost | `dev-build` async (202), status di dashboard; `useTokens=false` (subscription). |
| Dev artifact ke-commit (poison) | Gitignore `loader.dev.obfuscated.luau`; build di VPS doang. |
| Token bocor di URL/log | TTL pendek 1 jam; `no-store`; bisa di-revoke instan (matiin dev mode). |

## Fase implementasi
1. **Config + security:** `loader_dev.ts`, `dev_loader_token.ts`, route `luaegisdev.luau` (404-gate + no-store), action `dev-token`/`dev-config`.
2. **Dev build pipeline:** `build_loader.ts --dev` + action `dev-build` + proxy `luraph-nodes`.
3. **Loader template:** tambah `LocalPlayer.UserId` + dev arming → `build-loader` (VPS).
4. **Gate auth_init:** AND-allowlist + admin + arm `__dev_mode`.
5. **UI:** card Development mode + modal Luraph + snippet + console reuse.
6. **`/security-review` + `/simplify` + `/code-review`** → deploy VPS (build-loader + dev-build di server).

## Verifikasi (test plan)
- Dev mode OFF → `GET /scripts/v4/req/luaegisdev.luau` (dengan/tanpa token) = **404**.
- Dev mode ON, tanpa token / token expired / non-operator → **404**.
- Dev mode ON + token valid → serve dev loader, header `no-store`, gak ke-cache CF (cek `cf-cache-status`).
- Modal Luraph: option ke-render dinamis, badge Premium muncul, dependency auto-disable, save persist.
- `dev-build` → artifact `loader.dev.obfuscated.luau` kebentuk, status di dashboard update.
- Sesi dev real: script/key/roblox-id match → `__dev_mode=true`, console nampung telemetry verbose; salah satu mismatch → refuse.
- `npx tsc --noEmit` bersih; `npm run loader-safe` tetep lolos.
