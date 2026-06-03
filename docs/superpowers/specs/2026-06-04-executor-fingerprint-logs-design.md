# Executor fingerprint exec-log dashboard

**URL:** `/sync/executor-fingerprinting/logs` (main host `luaegis.net`)
**Akses:** login Discord, HANYA `discord_id === '1118453649727823974'`.
**Store:** Redis (hemat Supabase). Survives restart kalau Redis persisten (Upstash).

## Tujuan
Operator (lo) lihat SEMUA percobaan eksekusi loader (`/api/v9/auth_init`) — sukses & gagal
(termasuk init failed) — di-grup per executor (`<name>-fingerprint`), collapsible + search,
auto-sync (polling, gaperlu refresh). Buat debug + cari error.

## Data model
Entry (JSON):
```
{ ts, executor, outcome: 'ok'|'fail', code?, reason?, hwid_hash?, roblox_user?, script_id?, ip_hash?, loader_version? }
```
- `executor` = nama header (mis. `madium-fingerprint`); gagal tanpa header → `no-fingerprint`.
- Redis: `LPUSH execlog:<executor>` + `LTRIM 0 999` (cap **1000/executor**) + `SADD execlog:headers <executor>`.
- Privacy: simpan `ip_hash` (bukan IP mentah) + `hwid_hash` (kanonik), konsisten sama sistem.

## Emit hook (paling rapih — ga nyentuh 17 return site)
- `core/cache/exec_log.ts`: `record_ok(ctx)` / `record_fail(ctx, code, reason?)` — fire-and-forget,
  null-safe (`get_redis()` null → skip). Pola dari `loader_src_cache.ts`.
- `_v9_envelope.ts`: tambah field opsional `exec_ctx?` ke `v9_parse_opts`. Di
  `v9_unauthorized`/`v9_user_kick`/`v9_tamper_kick` (funnel semua gagal): `if (opts.exec_ctx)
  record_fail(...)`. Additive → controller lain (start/heartbeat) ga ke-emit (mereka ga set exec_ctx).
- `v9.auth_init.controller.ts`: bikin `exec_ctx` (mutable) abis baca fingerprint; `opts.exec_ctx =
  exec_ctx`; update `executor`/`hwid_hash`/`script_id`/`loader_version` pas resolved; `record_ok(exec_ctx)`
  di 2 site sukses (FFA + WL). Failure ke-emit otomatis lewat helper.

## API + route
- `controller/v3/sync/v3.exec_fingerprint_logs.controller.ts`: `accept_either_auth` (cookie) →
  `account_by_id` → **kalau `discord_id !== '1118453649727823974'` → 403** → `exec_log.read_grouped()`
  → `ok_response({ groups })`.
- `app/api/v3/sync/executor-fingerprinting/logs/route.ts`: one-liner pass-through.

## Page (auto-sync)
- `app/(dashboard)/sync/executor-fingerprinting/logs/page.tsx` (route group → URL `/sync/...`, sidebar persist).
- `'use client'`, `fetch` API tiap **3 detik** (`setInterval`, pola `users/page.tsx`), destructure `json.data.groups`.
- UI: HeroUI Table/Card/Input + Solar icons. **Grup collapsible per executor** + **search box**
  (filter code/reason/hwid/roblox/script). Entry: ok=ijo, fail=merah + code. Server-side gate ke-mirror
  di page (kalau discord_id bukan itu → render 403 state).

## Plumbing
- `middleware.ts`: `/sync` ke `__protected_prefixes` + `/sync/:path*` ke `config.matcher`.

## Files
- NEW: `core/cache/exec_log.ts`, `controller/v3/sync/v3.exec_fingerprint_logs.controller.ts`,
  `app/api/v3/sync/executor-fingerprinting/logs/route.ts`,
  `app/(dashboard)/sync/executor-fingerprinting/logs/page.tsx`.
- EDIT: `controller/v9/_v9_envelope.ts` (opts.exec_ctx + emit di 3 helper),
  `controller/v9/v9.auth_init.controller.ts` (build/wire exec_ctx + 2 record_ok),
  `middleware.ts` (protected + matcher).
- NO migration (Redis only). NO loader change.

## Verifikasi
- `npx tsc --noEmit` lolos.
- Login sbg `1118453649727823974` → page nampil grup + auto-update tiap 3s. Akun lain → 403.
- Trigger /init sukses + gagal → muncul di grup yang bener (sukses ijo, gagal merah + code).
- Restart pm2 → data masih ada (Redis persisten).
