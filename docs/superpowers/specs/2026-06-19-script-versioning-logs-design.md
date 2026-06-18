# Spec — Script Versioning Logs (riwayat versi per-script + restore/redo)

- **Tanggal:** 2026-06-19
- **Status:** Draft (menunggu review user)
- **Area:** `lua-aegis/` — dashboard page baru + v3 API + pipeline artifact obfuscated script
- **Akses:** owner-only (cookie session JWT, scoped per-project ownership)

---

## 1. Context & problem

User mau fitur "Script Versioning Logs": lihat riwayat versi tiap script, lalu **revert** ke versi lama dan **redo** balik lagi. Sekarang belum mungkin.

Kondisi sekarang (hasil audit kode):
- Tiap edit/upload script **nimpa** blob obfuscated di R2 (deterministic key `scripts/obfuscated/{project_id}/{script_id}.lua`) → **no history, no revert**.
- Kolom `scripts.version` cuma counter (`'0001'→'0002'`) yang naik tiap update apa pun (termasuk ganti toggle), bukan riwayat konten.
- **Source user TIDAK PERNAH dipersist** (constraint kunci dari user). Bukti:
  - `core/loader/wrap_script.ts:436` → `wrapped = __branding + minified + '\n' + source` → blob wrapped **mengandung plaintext source**, makanya sengaja **tidak pernah di-upload**.
  - `core/loader/luraph.ts` `obfuscate_and_store` → upload **hanya** blob obfuscated; komentar kode: *"the un-obfuscated wrapped blob is NEVER uploaded to R2"*.
  - create/update controller → `file_path` & `wrapped_file_path` **selalu null**.
- Serve path v9 (`preload` / `auth_start` / `script_serve` / `_v9_rekey`) butuh, untuk reproduce 1 versi: **blob obfuscated** + tuple metadata `{ obf_format, obf_build, obf_weave, weave_id, weave_local_uw }`. `ffa_mode` dibaca **live** dari row saat serve (cdn_key derivation), bukan baked ke blob.

## 2. Goals / non-goals

**Goals**
- Page dashboard baru `/versions` (styling mirror `settings`/`project`) berisi list script project, tiap baris accordion expand → version table.
- Snapshot versi otomatis tiap kali ada **upload file `.lua` baru** (perubahan kode), bukan perubahan toggle.
- **Restore** versi mana pun (append-only) → revert & redo cukup lewat satu tombol Restore.
- Cap versi per-plan: free 0 · starter 3 · pro 5 · pro+ 7 · max 15. Auto-prune oldest (ring buffer).
- Aman & rapih: **cuma simpan output Luraph (obfuscated)**, nol kebocoran source.

**Non-goals**
- **Tidak** simpan raw source / wrapped intermediate (hard constraint).
- **Tidak** ada view-source / download source (gak ada source buat ditampilin).
- **Tidak** ada diff antar versi (future).
- **Tidak** re-run Luraph saat restore (reuse blob → gak makan obfuscation quota).
- **Tidak** ngutak-atik `build_loader` / loader template (ini script content, bukan global loader).
- **Tidak** ganti kolom `scripts.version` (tetap counter seperti sekarang).

## 3. Keputusan scope (hasil brainstorming)

| # | Pertanyaan | Pilihan |
|---|---|---|
| 1 | Model revert/redo | **Append-only restore** — restore = re-publish jadi versi current baru. Nothing deleted (kecuali prune). Revert & redo dua-duanya lewat Restore. |
| 2 | Isi & trigger versi | **Source-only, on upload** — snapshot cuma saat upload file `.lua` baru. Ganti toggle gak makan slot. |
| 3 | Saat cap kepenuhan | **Auto-prune oldest** (ring buffer) — simpan N terbaru, oldest dibuang + blob R2 ikut dihapus. Edit gak pernah ke-block. |
| 4 | Layout page | **Expandable script rows** — accordion per-script → version table inline. |
| 5 | Apa yang disimpan | **Output Luraph (obfuscated) saja** — copy blob obfuscated + tuple metadata. Bukan source, bukan wrapped. |

---

## 4. Prinsip keamanan inti (HARD CONSTRAINT)

> Server **hanya** menyimpan output Luraph (blob obfuscated). Raw source & wrapped intermediate **tidak pernah** ditulis ke R2/DB. Snapshot versi = **copy blob obfuscated**, bukan source.

Konsekuensi: walau R2 jebol, yang kebuka cuma bytecode Luraph. Gak ada satu endpoint pun yang ngembaliin plaintext. Versioning mempertahankan invariant yang sudah ada di sistem hari ini.

## 5. Data model

Tabel baru `script_versions`. Denormalize `owner_id` + `project_id` biar bisa **4-way scope flat** (anti-IDOR), persis pola tabel `activity`.

```sql
-- migration 104_script_versions.sql (additive, apply manual — no runner)
create table script_versions (
  id             uuid primary key default gen_random_uuid(),
  script_id      uuid    not null references scripts(id)   on delete cascade,
  project_id     uuid    not null references projects(id)  on delete cascade,
  owner_id       uuid    not null references accounts(id)  on delete cascade,
  version_seq    integer not null,            -- nomor urut snapshot per-script (display: "Version N")
  obf_path       text    not null,            -- R2 key copy blob obfuscated versi ini
  obf_size       integer,                     -- ukuran blob (dari scripts.obfuscated_file_size)
  obf_format     integer not null,            -- 1 | 2
  obf_build      text,                         -- null utk format-1
  obf_weave      boolean not null default false,
  weave_id       text,                         -- null kalau gak diweave
  weave_local_uw boolean not null default false,
  note           text,                         -- nullable, future use (label versi)
  created_at     timestamptz not null default now()
);

create index script_versions_script_seq_idx on script_versions (script_id, version_seq desc);
-- RLS + grants mirror tabel `activity`/`scripts` (service-role only, no anon)
```

**R2 key blob versi:** `scripts/versions/{project_id}/{script_id}/{version_id}.lua` (isi = byte blob obfuscated). Semua segmen path dari UUID server-validated → **no path traversal**.

Catatan: `obf_size` diambil dari `scripts.obfuscated_file_size` (gak perlu download blob). Checksum **tidak** disimpan v1 (versi dibedakan via `version_seq` + `created_at` + `obf_size`) → snapshot = murni R2 server-side copy + DB insert, tanpa download.

## 6. Alur

### A. Snapshot on upload
Dipanggil dari create controller (seq 1) & update controller (hanya kalau ada **file baru** di-upload), **setelah** `obfuscate_and_store` sukses:
1. Baca `scripts` row (scoped) → ambil `obfuscated_file_path` + tuple metadata + `obfuscated_file_size`. Kalau `obfuscated_file_path` null → skip (gak ada artifact buat di-snapshot).
2. R2 **server-side copy**: `scripts/obfuscated/{pid}/{sid}.lua` → `scripts/versions/{pid}/{sid}/{new_id}.lua`. Kalau copy gagal → batal, gak insert row.
3. Insert `script_versions` row (`version_seq = max(seq)+1`, isi tuple metadata). Kalau insert gagal setelah copy → best-effort delete blob versi.
4. **Prune**: baca cap dari plan; hapus semua row kecuali N terbaru + delete blob R2-nya.

Source di controller cuma transient di memory (buat di-wrap+obfuscate) → **tidak pernah ditulis**.

### B. Restore (append-only) — `POST .../versions/[version_id]/restore`
1. Rate-limit + `verify_session` → `owner_id`.
2. Ownership pre-flight: load version **4-scope** (`version_id, script_id, project_id, owner_id`) → 404 kalau bukan punya dia (gak bocorin eksistensi).
3. R2 server-side copy: blob versi → key obfuscated current (overwrite). Fail → return error, row live gak disentuh.
4. Update `scripts` row: set `obfuscated_file_path` (key sama), `obfuscated_file_size`, `obf_format`, `obf_build`, `obf_weave`, `weave_id`, `weave_local_uw` = nilai snapshot; bump `version` counter. **`ffa_mode`/`heartbeat`/`fast_mode`/`dev_consoles` dibiarkan** (live setting, bukan bagian versi kode).
5. Snapshot ulang hasil restore jadi versi baru (langkah A2-A4) → inilah append-only-nya (bikin redo jalan, dan blob tetap ada walau aslinya ke-prune).
6. Invalidate `script_cache` + `bootstrap_cache`. **Tanpa `build_loader`, tanpa obfuscation quota** (gak ada Luraph call).

**Kenapa restore tanpa re-Luraph aman & 1:1:** blob obfuscated + tuple `{obf_format, obf_build, obf_weave, weave_id, weave_local_uw}` cukup buat semua serve path reproduce versi itu persis (format-2 inner key = `HMAC(BS_SECRET, 'ikv1:'+script_id+':'+obf_build)`, `script_id` konstan + `obf_build` tersimpan per-versi → inner key reproducible).

### C. Prune (ring buffer)
Setelah insert versi baru: `SELECT id, obf_path FROM script_versions WHERE script_id=$1 ORDER BY version_seq DESC OFFSET <cap>` → delete row + blob R2. Idempotent; race human-paced (upload multipart) → worst case transient ±1, self-correct di edit berikutnya (acceptable).

## 7. Plan gating

Tambah ke `lib/plan_limits.ts` (single source of truth):
```ts
// di plan_limit_row:
max_script_versions: number
// di PLAN_LIMITS: free 0 · starter 3 · pro 5 · pro_plus 7 · max 15
// helper baru:
export function plan_max_script_versions(plan: account_plan): number
```
Cap dibaca server-side saat prune. Free = 0 → fitur **locked** di UI (free juga gak bisa bikin script). Cap dipaksa server-side, **gak pernah percaya client**.

## 8. API (dashboard-only, cookie + CSRF)

Route handler one-liner → controller `controller/v3/projects/v3.script_versions.controller.ts`.

```
GET  /api/v3/projects/[project_uuid]/scripts/[script_uuid]/versions
     → { versions: [{ id, version_seq, obf_size, created_at, is_current }] }   newest-first
POST /api/v3/projects/[project_uuid]/scripts/[script_uuid]/versions/[version_id]/restore
     → msg_response('Version restored')   (return updated list opsional)
```

- **Bukan** bot route → **tidak** sentuh `__bot_route_patterns`. CSRF di-handle middleware otomatis (POST mutating).
- Tiap query DAL **4-way scoped** (`version_id, script_id, project_id, owner_id`).
- Validasi input: semua UUID di-validate format dulu; reject kalau bukan UUID.
- Rate-limit per endpoint+IP (`restore` bucket lebih ketat dari `list`); rate-limit headers di tiap response.
- Semua response lewat `ok_response`/`msg_response`/`err_response`.

## 9. UI/UX

Page baru `app/(dashboard)/versions/page.tsx` — `'use client'`, styling **mirror `settings`/`project`** (`liquid-glass-border`, token `text-foreground/*` + `bg-surface`, `@solar-icons/react`, `csrf_fetch`, `toast`). Scope ke project aktif pakai mekanisme yang sama dengan scripts page (verify saat implementasi). File dipecah kecil-kecil.

- **Header**: icon + "Version History" + subtitle. Chip cap ("2 / 3 versions · Starter").
- **Body**: HeroUI `Accordion` — tiap script = 1 baris (nama + current version + "2/3 versions"). Expand → `Table` versi newest-first:
  - Kolom: **Version** (`#seq` + chip "Current" di terbaru), **Size**, **Saved** (relative time), **Actions** (tombol **Restore**).
  - **Restore** → `AppModal` (squircle, `liquid-glass-border`) konfirmasi: *"Restore Version N? This re-publishes that version as the current one."* → POST → `toast.success` + refresh list.
- **States**: `Skeleton` (loading), empty ("No version history yet" saat baru 1 versi), **locked card** ("Upgrade to enable version history") buat plan tanpa akses.
- **Deep-link**: dari scripts page, action menu "Version history" → `/versions?script=<id>` auto-expand baris itu (wrap `useSearchParams` di `Suspense`).
- **Nav**: tambah entri sidebar `Versions` (`lib/nav_items.tsx` + icon `@solar-icons/react`).
- Copy UI **English-only** (label, toast, modal body).

## 10. Keamanan checklist

- [ ] **No source storage** — versioning cuma copy blob obfuscated; gak ada path yang nulis raw/wrapped (jaga invariant).
- [ ] **IDOR** — semua query 4-way scoped; restore pre-flight ownership; gagal = 404.
- [ ] **Path traversal** — R2 key dari UUID server-validated doang.
- [ ] **CSRF** — POST restore lewat middleware double-submit (dashboard route).
- [ ] **Rate-limit** — per endpoint+IP, headers di tiap response.
- [ ] **No orphan blobs** — prune & `script_delete` hapus blob R2 versi (row cascade via FK).
- [ ] **Atomicity** — R2 copy dulu → insert row; rollback best-effort kalau gagal.
- [ ] **Plan cap** server-side, gak percaya client.
- [ ] **Envelope** — semua response `ok_response`/`msg_response`/`err_response`, gak ada `success` di dalam data.
- [ ] **Fail-closed** — restore gagal di R2 copy → row live utuh, return error.

## 11. Daftar perubahan file

**Baru**
- `core/database/migrations/104_script_versions.sql` (additive, apply manual + reminder backup)
- `models/db/script_versions.models.ts` — type `script_version_row`
- `core/database/dal/script_versions.ts` — `versions_list`, `version_by_id`, `version_insert`, `versions_prune`, `versions_paths_for_script` (DB-only, double-scoped)
- `core/storage/r2.ts` — extend: `r2_copy(src_key, dst_key)` server-side copy + key builder versi + `delete_version_blob`
- `core/scripts/versioning.ts` — orchestration DRY: `snapshot_current_version(...)`, `restore_version(...)`
- `controller/v3/projects/v3.script_versions.controller.ts` — `handle_list_versions`, `handle_restore_version`
- `app/api/v3/projects/[project_uuid]/scripts/[script_uuid]/versions/route.ts` (GET)
- `app/api/v3/projects/[project_uuid]/scripts/[script_uuid]/versions/[version_id]/restore/route.ts` (POST)
- `app/(dashboard)/versions/page.tsx` + komponen kecil (`version_accordion.tsx`, `version_table.tsx`, `restore_dialog.tsx`)

**Edit**
- `controller/v3/projects/v3.projects_scripts_create.controller.ts` — panggil `snapshot_current_version` setelah obfuscate sukses (seq 1)
- `controller/v3/projects/v3.script_manage.controller.ts` — panggil `snapshot_current_version` hanya kalau ada file baru di-upload
- `core/database/dal/projects.ts` `script_delete` — hapus blob R2 versi (via `versions_paths_for_script`)
- `lib/plan_limits.ts` — field `max_script_versions` + helper
- `lib/nav_items.tsx` — nav entry `Versions`

## 12. Risiko & catatan

- **Migration manual** (no runner) → sertakan reminder `npm run db:backup` sebelum apply.
- **Storage**: tiap versi = 1 copy blob obfuscated; bounded by cap (3–15) × script. R2 murah, acceptable.
- **`scripts.version` vs `version_seq`**: dibiarkan beda. `version` = counter lama (bump tiap update); `version_seq` = nomor snapshot kode. UI history pakai `version_seq` ("Version N · Current") biar konsisten.
- **Konvergensi serve**: setelah restore, eksekusi baru langsung dapet versi target (loader fetch tiap run); sesi in-flight gak kena.
- **Prune race**: human-paced, idempotent, self-correct → diterima tanpa lock.
- **Project-scoping page**: ikut mekanisme scripts page yang ada (verify saat impl).

## 13. Verifikasi (end-to-end)

1. `npx tsc --noEmit -p tsconfig.json` bersih di `lua-aegis/` (hapus `tsconfig.tsbuildinfo` dulu).
2. Upload script baru → muncul Version 1. Upload file lagi → Version 2 (current). Ganti toggle doang → **gak** nambah versi.
3. Restore Version 1 → jadi current (append-only: muncul versi baru = copy V1), eksekusi baru dapet konten V1; **tanpa** kenaikan obfuscation quota.
4. Cap: pada Starter, versi ke-4 → oldest ke-prune (row hilang + blob R2 ke-delete), edit gak ke-block.
5. IDOR: akun lain hit `/versions/[id]/restore` punya orang → 404. Free plan → page locked.
6. Hapus script → semua blob versi di R2 ikut kehapus (no orphan).
7. **No source**: cek gak ada raw/wrapped key ke-write di seluruh flow versioning.

## 14. Urutan implementasi

1. **Data + plan**: migration `104` + `script_version_row` + `plan_limits` (`max_script_versions` + helper).
2. **Storage + DAL**: `r2_copy`/key builder + `script_versions.ts` DAL.
3. **Orchestration**: `core/scripts/versioning.ts` (`snapshot_current_version`, `restore_version`) + wire ke create/update controller + `script_delete` cleanup.
4. **API**: controller `v3.script_versions` + 2 route handler (GET list, POST restore).
5. **UI**: page `/versions` + accordion/table/restore-dialog + nav entry + deep-link + states (skeleton/empty/locked).
6. **Verifikasi**: tsc + skill `/simplify` + `/security-review` + `/code-review`.
