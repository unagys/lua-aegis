# Loader tab — rapihin layout (Versions card + scope inputs)

**Tanggal:** 2026-06-05
**Status:** disetujui (visual companion, Direction A)
**File yang disentuh:** `lua-aegis/app/(dashboard)/sync/loader/page.tsx` (cuma satu file)
**Sifat:** frontend-only. Gak ada perubahan DB, API, atau data model. Murni display + layout.

---

## Tujuan

Operator "Loader" tab udah fungsional, tapi beberapa bagian kebaca berantakan. User minta "lebih rapih". Lewat visual companion, kita udah konfirmasi 5 titik yang mau dibenerin dan satu titik yang sengaja dibiarin.

## Ruang lingkup

**Masuk scope (5 fix yang user pilih):**

1. Angka versi epoch mentah (`1780594994`) yang kebaca kaya timestamp.
2. Tabel Versions yang sparse + kolom gak rapih (chip status nyendiri di kolom kosong, dua header kosong, jarak Size↔Note lebar).
3. Kolom "Note" yang ngedobel waktu build (nampilin ISO mentah `build 2026-06-04T17:43:14.000Z`).
4. Subtitle "Live: … · min-version gate: …" yang cuma teks polos dua angka panjang.
5. Input scope (Script IDs / Key IDs) yang ke-stack full-width, makan ruang vertikal.

**Di luar scope (sengaja dibiarin):**

- Console kosong (~46vh void) pas testing mode off. Itu area log live, butuh ruang — user gak milih ini.
- Logika WS / polling / state console. Gak disentuh.
- Modal "update now" dan modal Details. Gak diubah strukturnya (kecuali seeding note draft, lihat §3).
- Backend `build_loader` dan isi kolom `note` di DB. Tetep nulis `build <ISO>` kaya sekarang — kita cuma ubah cara nampilinnya.

## Keputusan desain (Direction A — "polished table")

User milih tetep pake **tabel**, bukan list/hero. Jadi struktur dasar tabel dipertahankan, tapi semua isinya dirapihin.

---

### 1. Stat strip ganti subtitle teks polos (fix #4)

**Penempatan eksplisit:** `Card.Header` disisain cuma `Card.Title` "Versions" (buang `Card.Description` Live/gate yang lama). Dua tile stat ditaruh paling atas di `Card.Content` (yang `p-0`), **di atas** banner pending. Karena Content `p-0`, bungkus strip-nya pake padding yang sejajar banner (`mx-4 mt-4` / `px-4`).

Dua tile stat:

- **Tile "Live"** — dot ijo kecil + label "Live", value `v{live.version}` (mono, tabular-nums), sub-teks `built {relative} · {size}`.
  - Kalo `status.live` null → value "—", sub "no build live".
  - `flash` (SuccessCheck pas build baru go-live) pindah ke sini: muncul di dalam/sebelah tile Live, bukan di subtitle. Komponen `SuccessCheck` tetep dipake apa adanya.
- **Tile "Min-version gate"** — label "Min-version gate", value `≥ v{min_version}` (mono), sub "older loaders are locked out".
  - Kalo `min_version` gak ada → "—".

Dua tile pake style frame kalem (bg `white/[0.025]`, border `white/[0.07]`, rounded-xl), sejajar `flex gap` di layar lebar.

### 2. Tabel Versions dirapihin (fix #1, #2)

Struktur kolom: **Status | Build | Size | Note | (aksi)**.

- **Status** — header dikasih label "Status" (sebelumnya kosong). Chip tetep: `live`→"current" (success), `pending`→"pending" (warning), `archived`→"archived" (default). Pake `__status_color` yang udah ada.
- **Build** — headline tanggal manusiawi + ID versi mono di bawahnya:
  - Baris 1 (headline): `fmt_build(created_at)` → format `Jun 5, 2026 · 12:31 AM`.
  - Baris 2 (sub, mono dim): `v{version}`.
  - Ini yang benerin #1: angka epoch turun jadi ID sekunder yang kalem, tanggal jadi yang utama.
- **Size** — rata kanan (`text-right`), mono, `fmt_kb(size_bytes)`. Header juga rata kanan.
- **Note** — lihat §3.
- **Aksi** — kolom icon pencil (Details), header dibiarin kosong (konvensi umum buat kolom aksi icon). Ini satu-satunya header kosong yang tersisa, dan itu wajar.

Hapus `min-w-[680px]` yang kelebaran → turunin ke sekitar `min-w-[560px]`, `Table.ScrollContainer` tetep dipertahanin biar aman di layar sempit.

### 3. Note: suppress auto-ISO (fix #3)

Auto-build nyimpen note `build <ISO>` yang cuma ngedobel kolom Build. Pilihan user: **anggap note auto-ISO = gak ada note → tampil "—"**.

- Helper baru `is_auto_note(note?: string): boolean` → true kalo note cocok pola auto-build. Deteksi pake regex yang ketat: diawali `build ` lalu tanggal ISO, mis. `/^build \d{4}-\d{2}-\d{2}T/`. (Plus optional: string ISO telanjang.)
- Di cell Note: `is_auto_note(b.note) || !b.note` → render "—". Selain itu → render `b.note` apa adanya (note asli kaya "anti-tamper fix" tampil normal).
- **Konsisten di modal Details:** pas `open_detail`, kalo note tersimpan ternyata auto-ISO, seed `note_draft` jadi `''` (bukan ISO-nya), biar field edit mulai kosong dan "Save note" nulis note beneran. Tombol "Save note" tetep disabled kalo draft == note tersimpan — tapi karena draft di-seed '' sedangkan tersimpan = ISO, tombol aktif; itu OK (operator emang diharapkan ganti). Murni display/seed, DB gak diutak-atik sampe operator nge-save.

> Catatan: ini layer tampilan doang. Isi DB tetep `build <ISO>`. Reversible total.

### 4. Scope inputs sejajar (fix #5)

Di Card "Testing mode", dua field "Script IDs (comma-separated)" dan "Key IDs (comma-separated)" yang sekarang ke-stack diubah jadi grid 2 kolom:

- `grid grid-cols-1 sm:grid-cols-2 gap-3` (atau gap-4) — sejajar di ≥sm, numpuk di layar sempit.
- Sisanya (toggle "My own sessions", logika `scope_dirty`, tombol "Save scope") gak berubah.

### 5. Banner pending (rapi minor)

Copy banner disesuaiin dikit biar konsisten sama mockup yang disetujui: "**v{version}** is built and pending. Not live yet." + tombol "Update now". (Opsional/minor — boleh tetep pake copy lama kalo mau minimal churn.)

---

## Helper baru yang dibutuhin

Ditaruh di file yang sama, gaya konsisten (single-line comment, blank line abis `{` dan sebelum `}`):

- `fmt_build(ms: number): string` — `Mon D, YYYY · h:MM AM` via `toLocaleString('en-US', …)`. Fallback `String(ms)` kalo invalid.
- `fmt_relative(ms: number): string` — "just now" / "N min ago" / "N hours ago" / "N days ago". Manual, gak usah `Intl.RelativeTimeFormat` biar simpel + aman.
- `is_auto_note(note?: string): boolean` — deteksi pola note auto-build.

`fmt_ts` / `fmt_clock` / `fmt_kb` yang lama tetep ada (`fmt_ts` masih dipake di modal; `fmt_clock` di console; `fmt_kb` di mana-mana).

## Yang TIDAK berubah

- Semua handler aksi (`rebuild`, `make_live`, `toggle_testing`, `save_scope`, `save_note`, `clear_console`).
- WS/polling, state console, filter/level/unseen, scroll-pin.
- Envelope API, endpoint `/api/v3/sync/loader`, data model `loader_build`/`loader_status`/`testing_config`.
- Console card + empty-state.
- Komponen `SectionHeader`, `SuccessCheck`.

## Verifikasi

- `npx tsc --noEmit` di `lua-aegis/` mesti lulus (hapus `tsconfig.tsbuildinfo` dulu kalo perlu).
- Cek manual di `npm run dev`: tabel dengan 0 build (empty state lama tetep jalan), 1 build pending, build live + pending + archived, note asli vs note auto-ISO, `status.live` null.
- Skill abis ngoding: `/simplify`, `/security-review`, `/code-review` (per CLAUDE.md). Security-review di sini ringan (gak ada perubahan auth/data), tapi tetep dijalanin.
- Copy user-facing tetep English. Gak ada uppercase styling. Icon dari `@solar-icons/react`. Semua import pake alias.

## Risiko

- Kecil. Satu file, frontend, gak ada perubahan data. Risiko utama cuma salah format tanggal / regex auto-note kelewat agresif (mitigasi: regex ketat, real note "anti-tamper fix" dijaga lolos).
