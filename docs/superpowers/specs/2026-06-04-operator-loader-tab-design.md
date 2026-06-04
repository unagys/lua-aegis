# Spec — Operator "Loader" Tab (version management + pending-update + testing-mode console)

- **Tanggal:** 2026-06-04
- **Status:** Draft (menunggu review user)
- **Area:** `lua-aegis/` — operator section dashboard + loader build/serve pipeline + loader runtime
- **Akses:** operator-only (`__OPERATOR_DISCORD_ID`)

---

## 1. Context & problem

Operator butuh kontrol loader dari dashboard, bukan cuma SSH + CLI. Tiga kebutuhan:

1. **Lihat & kelola versi loader** — list versi, revert ke versi lama, lihat metadata.
2. **Pending-update gate** — `build-loader` JANGAN langsung live. Build baru landing sebagai *pending*; operator promote via modal "A new loader version — update now?".
3. **Testing-mode console** — toggle yang bikin verbose log loader (anti-tamper, hasil /init, loader flow) muncul di console di tab ini, buat debugging.

Kondisi sekarang (hasil audit kode):
- Tiap `build-loader` **nimpa** 1 artifact (`core/loader/loader.obfuscated.luau`) + tulis `.min_loader_version` langsung → **auto-live, no history, no revert**.
- Loader di-serve dari disk (`app/scripts/v4/req/luaegisinit.luau/route.ts`) + Redis-cache by mtime; gate versi di `/api/v9/auth/init`.
- Verbose log loader (`warn`/`print`, anti_tamper reason) cuma ke console executor **lokal**, gak dikirim ke server.
- Pipeline log operator udah ada: `exec_log.record_*` → Redis → `/ws/exec-logs` (operator-gated) → tab `/sync/executor-fingerprinting/logs`.

## 2. Goals / non-goals

**Goals**
- Tab operator baru `/sync/loader` (operator-only) berisi: version list (revert/promote/download/metadata), pending-update modal, testing-mode console.
- Build loader = pending-first; promote eksplisit oleh operator.
- Versi loader diarsip (disk + R2 mirror) supaya bisa di-revert.
- Testing-mode verbose log streaming, scoped (sesi operator **atau** script/key yang ditandai), nol overhead buat customer biasa.

**Non-goals**
- Gak ngotak-atik `.format2_min_loader_version` / `.weave_min_loader_version` (rollout terpisah; boleh ditampilin read-only).
- Gak bikin history buat build yang udah ada sebelum fitur ini (history mulai dari nol).
- Gak ganti algoritma obfuscation / crypto loader.

## 3. Keputusan scope (hasil brainstorming)

| # | Pertanyaan | Pilihan |
|---|---|---|
| 1 | Urutan build | **B** — semua dalam 1 spec |
| 2 | Alur build/update | **C** — build CLI di VPS = jalur utama (→ pending) + tombol "Rebuild now" darurat |
| 3 | Scope testing-mode | **D** — gabungan: sesi operator **atau** script/key yang ditandai |
| 4 | Storage artifact versi | **C** — disk (hot-path) + mirror R2 (durable/audit) |

---

## 4. Arsitektur — Bagian A: tab + version management + pending-update

### A1. Tab shell (pola persis `/sync/system`)
File baru:
- `app/(dashboard)/sync/loader/page.tsx` — client component, gate `forbidden` (403 screen kalau bukan operator).
- `app/(dashboard)/sync/loader/layout.tsx` — (opsional) font Geist Mono buat console (kaya System tab).
- `controller/v3/sync/v3.loader.controller.ts` — handler GET (status + version list + testing config) + aksi (promote/revert/rebuild/set-min/testing-config). Gate `account.discord_id !== __OPERATOR_DISCORD_ID` → 403.
- `app/api/v3/sync/loader/route.ts` — one-liner GET; route handler aksi (POST) sesuai kebutuhan (bisa 1 route + action field, atau sub-routes).

Edit:
- `lib/nav_items.tsx` — tambah 1 entri `{ href: '/sync/loader', label: 'Loader', operator_only: true, icon: <…@solar-icons/react…> }`. Sidebar auto-filter (`components/layout/sidebar.tsx`).

### A2. Version storage (pilihan C)
- **Manifest** = tabel DB baru `loader_builds`:
  ```
  loader_builds(
    version      bigint primary key,   -- unix-seconds (= loader version stamp)
    size_bytes   int,
    sha256       text,
    status       text,                 -- 'pending' | 'live' | 'archived'
    r2_key       text,                 -- lokasi mirror R2
    note         text,                 -- opsional (commit msg / catatan)
    created_at   timestamptz default now()
  )
  ```
  Migration **additive**, di-apply manual (no migration runner — lihat memory).
- **Artifact disk:** `core/loader/loader_builds/<version>/loader.obfuscated.luau` (arsip) + slot **live** tetap `core/loader/loader.obfuscated.luau` (gak ganti path → serve path utuh).
- **R2 mirror:** `loaders/<version>/loader.obfuscated.luau` via `core/storage/r2.ts`.

### A3. Perubahan build pipeline (`scripts/build_loader.ts`)
Inti: **berhenti auto-live**.
- Sekarang: tulis `loader.obfuscated.luau` (live) + `.min_loader_version` langsung.
- Jadi: tulis artifact ke `loader_builds/<version>/`, mirror ke R2, **insert manifest `status=pending`**. **JANGAN** sentuh slot live `loader.obfuscated.luau` dan **JANGAN** tulis `.min_loader_version`. Live + min-version cuma berubah saat **promote**.
- `.loader_cache` (last-good fallback) tetap seperti sekarang.

### A4. Promote / revert (server-side, controller aksi)
- **Promote (pending → live):** copy `loader_builds/<v>/…` → slot live `loader.obfuscated.luau`, tulis `.min_loader_version = <v>`, manifest: `<v>=live`, live lama → `archived`, invalidate cache (mtime ke-bump otomatis + `invalidate_bootstrap_cache` kalau perlu). Client lama → `OUTDATED_LOADER` di `/init` → auto re-fetch. Sesi in-flight **gak** kena (gate cuma /init).
- **Revert:** sama kaya promote tapi target versi `archived` lama. *Catatan konvergensi:* eksekusi baru langsung dapet versi lama (executor re-fetch tiap run). Opsi **"re-stamp & force"** = copy konten versi lama tapi stamp version baru (lebih tinggi) supaya `.min_loader_version` bisa naik & paksa semua re-fetch.
- **Set as min-version:** tulis `.min_loader_version` manual (gate tanpa ganti artifact).

### A5. Pending-update modal (UI)
- `page.tsx` ambil status dari controller; kalau ada manifest `status=pending` (version > live) → render modal (`AppModal`): *"A new loader version (vXXXX) is available — update now?"* + tombol **Update now** (promote) / **Later**.
- Version list (Table): kolom Version / Date / Size / Status (chip) / Actions (Promote|Revert|Download|View). "Rebuild now" = tombol terpisah (panggil build server-side; Luraph ~60s; hasil → pending).

---

## 5. Arsitektur — Bagian B: testing-mode console

### B1. Config & scope (pilihan D) — Redis
- Key Redis `loader:testing:config` = `{ enabled: bool, operator_sessions: bool, script_ids: string[], key_ids: string[] }`. Operator-writable via controller aksi. Dibaca pas `/init`.
- Saat `enabled`, server tandai sesi = testing kalau: `operator_sessions && discord_id == operator`, **atau** `script_id ∈ script_ids`, **atau** `key_id ∈ key_ids`.

### B2. Flag delivery
- `/init` response (`controller/v9/v9.auth_init.controller.ts`, build payload ~L662-689) tambah `__testing_mode: boolean`. **Server yang nentuin** (client gak bisa palsuin). Loader baca → simpan upvalue → aktifin verbose emit utk sesi itu.

### B3. Dua lapis log
- **Lapis 1 — server-side (TANPA rebuild loader):** saat testing-on + sesi in-scope, server emit entri verbose yang dia udah punya (hasil `/init`, tamper report, `/start` decrypt/deliver, heartbeat, kick reason) ke stream baru via `exec_log`. Langsung jalan.
- **Lapis 2 — loader-side (BUTUH rebuild):** `loader.template.lua` emit langkah flow client (validate bsdata → sync nodes → /start → decrypt → loadstring → execute) + detail anti-tamper pre-/init. Gated `if __testing_mode`.

### B4. Transport (loader → server)
- Endpoint baru ringan: `POST /api/v9/tlog` — auth **session_id + ws_token** (udah ada). Body = batch baris log.
- Loader: **buffer** baris, kirim batch tiap ~2-3s via `task.spawn` (fire-and-forget, non-blocking → beban minim, aman utk freeze-13s).
- Server **re-validasi** sesi beneran in-scope (cek `loader:testing:config` + session) sebelum nerima → anti-spam.
- Simpan ke Redis **`testlog:loader`** (cap ~500, terpisah dari exec-logs) → PUBLISH → WS.

### B5. Console di tab
- Panel "Testing Console" (section di `/sync/loader`): tampilan terminal (Geist Mono) `[ts] [sesi-pendek] [level] pesan`, live via **`/ws/exec-logs` yang sudah ada, di-extend dengan `kind: 'test'`** (keputusan: reuse channel, BUKAN bikin `/ws/loader` baru — operator socket + gate udah ada di situ).
- Kontrol: master toggle ON/OFF + scope (checkbox "my sessions" + picker script/key) + tombol **Clear**.

### B6. Keamanan & beban
- Operator-only di REST + WS + endpoint `tlog` (re-validasi scope server-side).
- Customer biasa: flag OFF → **nol** overhead (loader gak emit/kirim).
- Cap Redis terpisah + Clear; batch + fire-and-forget jaga perf.
- Lapis 2 ubah `loader.template.lua` → **wajib `npm run build-loader` di VPS** → masuk ke pending-flow Bagian A (build → pending → promote). Fitur nge-dogfood dirinya sendiri.

---

## 6. Data model & channel ringkas

- **DB:** `loader_builds` (lihat A2). Migration additive, apply manual.
- **Redis:** `loader:testing:config` (config), `testlog:loader` (stream verbose, cap ~500), reuse `execlog:new` PUBLISH channel dengan `kind:'test'`.
- **File disk:** `loader.obfuscated.luau` (live, tetap), `loader_builds/<v>/loader.obfuscated.luau` (arsip), `.min_loader_version` (gate, ditulis saat promote).
- **R2:** `loaders/<v>/loader.obfuscated.luau`.

## 7. API (semua operator-gated)

```
GET  /api/v3/sync/loader                 → { live, pending, versions[], testing_config }
POST /api/v3/sync/loader/promote         → { version }            promote (atau pending→live)
POST /api/v3/sync/loader/revert          → { version, restamp? }  set versi lama live
POST /api/v3/sync/loader/rebuild         → trigger build_loader.ts server-side (→ pending)
POST /api/v3/sync/loader/min-version     → { version }            set .min_loader_version manual
POST /api/v3/sync/loader/testing         → { enabled, operator_sessions, script_ids, key_ids }
POST /api/v3/sync/loader/testing/clear   → flush testlog:loader
POST /api/v9/tlog                        → loader batch verbose log (session_id+ws_token auth)
```
WS: reuse `/ws/exec-logs` (+ `kind:'test'`). Semua REST POST mutating → patuh CSRF/middleware allowlist seperti pola yang ada.

## 8. Daftar perubahan file

**Baru**
- `app/(dashboard)/sync/loader/page.tsx` (+ `layout.tsx` opsional)
- `controller/v3/sync/v3.loader.controller.ts`
- `app/api/v3/sync/loader/route.ts` (+ route aksi)
- `app/api/v9/tlog/route.ts` + `controller/v9/v9.tlog.controller.ts`
- `core/loader/loader_builds_dal` (manifest CRUD) + migration `NNN_loader_builds.sql`
- `core/cache/loader_testing.ts` (config get/set di Redis) + extend `core/cache/exec_log.ts` (testlog + record_test)

**Edit**
- `scripts/build_loader.ts` (pending-first; arsip + R2 + manifest)
- `app/scripts/v4/req/luaegisinit.luau/route.ts` (tetap baca slot live; promote-aware kalau perlu)
- `controller/v9/v9.auth_init.controller.ts` (`__testing_mode` di response + cek scope)
- `core/loader/loader.template.lua` (Lapis 2 verbose emit + POST `/tlog`) → **rebuild VPS**
- `server.ts` (broadcast `kind:'test'` di `/ws/exec-logs`) / `core/realtime/ws_registry.ts`
- `lib/nav_items.tsx` (nav entry)
- `middleware.ts` (kalau `/api/v9/tlog` perlu masuk `__bot_route_patterns` / loader allowlist)

## 9. Risiko & catatan

- **`loader.template.lua` edit = mandatory `build-loader` di VPS** (Luraph 30-60s) + obfuscate-on-VPS-only. Build itu sendiri sekarang → pending → promote.
- **Freeze-13s:** Lapis 2 nambah POST; mitigasi = batch + task.spawn + cuma saat testing-on (customer normal nol overhead).
- **Migration manual** (no runner). Sertakan reminder backup sebelum apply.
- **Revert konvergensi:** executor re-fetch tiap run → eksekusi baru langsung dapet versi target; opsi re-stamp utk paksa total.
- **R2 hot-path:** serve tetap dari disk; R2 cuma arsip/mirror (bukan jalur serve) → gak nambah latency/bandwidth serve.

## 10. Verifikasi (end-to-end)

1. `npx tsc --noEmit` bersih di `lua-aegis/`.
2. Tab `/sync/loader` cuma kebuka buat operator (cek 403 utk akun lain).
3. Build (CLI/Rebuild now) → muncul entri `pending` + modal; live + `.min_loader_version` belum berubah.
4. Promote → slot live ke-update, `.min_loader_version` naik, eksekusi baru dapet loader baru; sesi lama gak ke-kick.
5. Revert → versi lama live lagi.
6. Testing OFF → loader gak emit (verifikasi nol request `/tlog`). Testing ON + sesi in-scope → console nampilin init/anti-tamper/flow live; out-of-scope sesi gak muncul.
7. `loader-safe` tetap pass setelah edit template; build-loader sukses di VPS.

## 11. Urutan implementasi (dalam 1 spec)

1. **A** — manifest DB + build_loader pending-first + arsip/R2 + tab shell + version list + promote/revert + modal. (gak sentuh loader runtime)
2. **B-lapis1** — testing config Redis + `__testing_mode` di /init + server-side verbose + console panel + WS `kind:'test'`. (gak sentuh loader runtime)
3. **B-lapis2** — `loader.template.lua` verbose emit + `/api/v9/tlog` + build-loader VPS → pending → promote.
