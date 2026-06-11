# Rencana Security Loader — Lever TANPA Re-upload (Roadmap)

**Dibuat:** 2026-06-11
**Scope:** hardening yang berlaku ke script EXISTING tanpa owner re-upload/re-obf.
**Konteks:** owner pilih tetap obfuscated-only + badge (raw source TIDAK disimpan). Jadi
apa pun yang nyentuh woven body / wrapper = butuh re-upload → OUT of scope. Dokumen ini
cuma lever yang jalan lewat **(a) loader template** (build-loader → fleet self-heal via
`/init` min_loader_version bump, nol re-upload) dan **(b) server-side delivery/abuse**.

---

## Temuan utama: sebagian besar SUDAH beres

Lever no-re-upload yang udah deployed / in-code (jangan dikerjain ulang):

| Proteksi | Lokasi | Nutup apa |
|---|---|---|
| format-2 / FMT1_REKEY | server, `v9.auth_start` + `loader:4411` | Blob capture dari network = inert (rk per-sesi, HWID-bound, never on-wire) |
| Wipe plaintext + forced GC | `loader.template.lua:4472-4473` | Window `getgc`/string-scan dipersempit (source di-nil + GC tepat pasca-loadstring) |
| newcclosure-wrap + setstackhidden user fn | `loader:4511-4519` | getproto/getconstants/getupvalues atas fungsi ter-compile mati |
| Unhook loaders + troll-feed | `loader:4442` + `:4389` | Hook loadstring dibunuh sebelum source nyentuh; hook yang ketauan dikasih payload palsu |
| Per-script `__uw` gate (wpl) | `v9.rs:184` + `loader:4539` | Script local-uw → loader skip publish `getgenv().__uw` |
| INTENSE_VM_STRUCTURE | Luraph config (new obf) | VM lebih susah di-devirtualize (obf baru aja) |
| Pre-exec anti-tamper sweep | `loader:4385` | Hook yang dipasang saat network round-trip ke-catch |

**Artinya:** posture no-re-upload udah kuat. Yang tersisa tinggal sedikit, dan sisanya
kebentur arsitektur (lihat bagian BLOCKED).

---

## OPEN — masih bisa dikerjain tanpa re-upload

### O1 — Duplicate-seed block — DITELITI, DITOLAK (jangan dikerjain)

Awalnya diusulkan: jadiin audit duplicate-seed (`v9.preload.controller.ts:219`) sebagai block
aktif. Setelah baca jalur `/pl` lengkap, **ditolak** — bukan lever yang sehat:
- **Sudah pernah dicabut.** Nonce per-`(uuid,seed)` di-remove (`:148-153`, `:22-25`) karena
  bootstrap cache (5min TTL) share satu seed across executions → block = "Failed to Fetch" tiap
  re-execute. Re-execute sah = seed sama. Nambah lagi = ngebalikin bug itu.
- **Moot di prod.** `:180` — kalau `obf_format>=2` ATAU `FMT1_REKEY` on (ON di prod), `/pl`
  cuma balikin marker; body asli dari `/start` re-keyed. Jadi "blob bocor via duplicate seed"
  gak kejadian di config sekarang.
- **Bukan gap.** Anti-replay sejati = auth_init envelope nonce (per-eksekusi, DB-backed) + AK1
  blob (useless tanpa cdn_key) + build_ts TTL (`:151-153`). Gerbang ada di `/start`, bukan `/pl`.

⇒ Tidak ada aksi. Audit duplicate-seed tetap berguna sebagai **observability** (alarm ops),
biarkan apa adanya.

### O2 — Loader runtime hardening lanjutan (LOW, hati-hati)

Window decrypt→loadstring udah dipersempit maksimal (O sudah nil+GC). Sisa ide-nya
kebentur dua tembok yang udah kecatet:
- **Frame-gap on woven** (`loader:4458` skip): bisa di-re-enable via loader edit (no re-upload),
  TAPI asumsi "woven inert offline" baru valid setelah `__uw` cutover (butuh re-upload).
  Tanpa cutover = false-kick risk di source woven yang lebih besar. **Skip sampai cutover.**
- **Trailer-HMAC integrity**: hashing 540KB pakai pure-Lua `hmac_sha256` = freeze. **Ditolak.**

Jadi O2 praktis: **tidak ada aksi aman sekarang.** Catat sebagai "ceiling tercapai".

---

## LONG-TERM — ceiling-breaker (FEATURE net-new, bukan toggle)

### L1 — Server-side secret store (refer-by-handle) — BELUM ADA

**Masalah kelas:** secret (webhook, API key, URL) yang di-bake di body script = ke-leak ke
key-holder yang dump runtime, terlepas dari weave/format-2 (physics: source jalan di client).

**Klarifikasi penting (jangan keliru):** `/api/v9/proxy` (LGS_SecureRequest,
`project_lgs_secure_request_proxy`) **BUKAN** solusi ini. Proxy itu macro CUSTOMER — script
ngirim `{ u: url, payload }` E2E-encrypted, proxy relay. Yang disembunyiin cuma dari **network
spy / HttpSpy**; url + payload **tetap plaintext di dalam source** → dump source tetap bocorin.
Dan secret-store-by-handle **belum ada** di codebase (grep `secret_store`/`secret_ref` = nol).

**Arah sebenarnya (net-new feature):** script refer secret lewat **handle** (mis. `LGS_Secret("wh_1")`),
server yang nyimpen value-nya, value **gak pernah** masuk body. Beda dari proxy: di proxy, nilai
asli tetap diketik di source; di secret-store, source cuma pegang handle opaque.

**Sifat no-re-upload:** server-side-nya bisa dibangun, TAPI script harus PAKAI handle → butuh
owner ngubah source (re-upload) buat existing. Jadi **otomatis cuma buat script BARU** (kalau
dijadiin default macro); existing tetap perlu owner. Effort = bangun store + macro + delivery,
bukan toggle. Catat sebagai aspirasi, bukan sprint berikutnya.

---

## BLOCKED tanpa re-upload (jujur — jangan dijanjiin bisa)

- **Leak `getgenv().__uw` (6 woven legacy):** nutup butuh re-wrap ke local-uw → butuh raw
  source → tidak disimpan. **Accepted debt** (owner decision 2026-06-11). Nutup natural pas
  owner re-upload (didorong badge). 6 ini tetap dapet format-2 (network-inert); sisa cuma
  decoder leak di sesi hidup.
- **Weave untuk 16 un-woven (redistribusi):** weave butuh parse raw source. Tanpa raw, blob
  tetap un-woven. **Cuma ketutup saat owner re-upload.** Mereka udah dapet format-2.
- **Per-session source watermark / attribution:** butuh variasi plaintext per-sesi = manipulasi
  source = butuh raw. **Blocked.**

Semua di atas = konsekuensi langsung obfuscated-only. Satu-satunya cara ngebukanya =
nyimpen raw (encrypted-at-rest), yang udah **ditolak owner**. Jangan diusulin ulang kecuali
owner buka lagi.

---

## Ringkasan eksekusi (no re-upload)

1. **Deploy badge "Need Update"** (sudah dikoding) — nudge buat migrasi natural.
2. **L1 — secret store refer-by-handle (net-new, BELUM ADA)** — feature jangka panjang;
   bikin script BARU max-protected otomatis. BUKAN proxy yang sekarang (itu cuma
   nyembunyiin dari network, nilai tetap di source).
3. Sisanya: **ceiling tercapai** untuk existing tanpa re-upload. O1 ditolak (footgun); O2
   mentok freeze/FP; nutup leak existing butuh re-upload. Posture udah kuat; sisa leak =
   accepted debt yang nutup natural lewat badge.

**Kesimpulan jujur:** tanpa re-upload, **tidak ada lever incremental yang aman + bernilai
sekarang.** Auth path udah solid, window plaintext udah dipersempit, delivery udah re-keyed.
Yang tersisa cuma fitur net-new (L1) buat script baru, atau nunggu owner re-upload buat yang
existing. Jangan bikin-bikin lever demi keliatan ada progress — itu nambah risiko, bukan keamanan.

## Catatan deploy (loader.template.lua)

Tiap edit template → `npm run build-loader` (substitute + Luraph + tulis artifact +
`.min_loader_version` atomik) → commit → push → VPS git pull + pm2 reload. Fleet self-heal
via `/init`. NOL re-upload script. (Ref: workflow loader update.)
