# Rencana Optimasi Egress Supabase — lua-aegis

> Dokumen perencanaan. Target: bikin egress Supabase **gak scale sama jumlah user aktif**, siap ke ratusan ribu concurrent.
> Status per 2026-06-25. Bahasa: Indonesia (sesuai konvensi planning). Identifier/kode tetap English.

---

## 1. Konteks & Diagnosis (TERUKUR, bukan tebakan)

Egress Supabase = **132 GB/bulan** (~4-5 GB/hari, rata). Diukur via `pg_stat_statements` (window 149 hari, app DB `qyqymudmsayyjsgnrjhy`):

- **~103 juta request REST** total. `set_config` (wrapper PostgREST per-request) = 49.6% dari semua statement → bukti volume request.
- **88% dari SEMUA request REST = 2 write heartbeat v9:**
  - `UPDATE sessions SET expires_at` (`session_refresh`) — 45.5jt (22%)
  - `UPDATE script_outbound_messages SET delivered_at` (`outbound_drain`) — 45.5jt (22%)
- Heartbeat nembak **tiap ~20 detik per sesi aktif** (`heartbeat_interval` default 20, `__hb_extend_s = 360`).
- Session READ udah ~99% dari Redis (`session_get` cuma 489K hit DB).

**Kesimpulan:** egress = **volume request kecil yang masif**, didominasi heartbeat. Proyeksi 100K concurrent ≈ **190 TB/bulan** kalau pola gak diubah.

**Yang BUKAN penyebab (jangan dikejar):** Supabase Storage (gak dipakai), blob loader (di R2, tagihan terpisah), dashboard poll (~1.6K/hari, 190× lebih kecil dari heartbeat), session reads (udah Redis-cached).

### Temuan tambahan
- **Client Supabase gak minta gzip** → tiap response ke-kirim mentah. Terukur: gzip motong **5.7×** (66KB→11.7KB).
- **26 call-site `count:'exact'`** → wrapper `total_result_set` (COUNT ekstra tiap read).
- **Gak ada `analytics_hourly`** → dashboard scan **raw `activity`** buat chart per-jam (unbounded, bom waktu di skala besar).
- Purge sessions: `DELETE sessions WHERE expires_at < now` — **NOL grace**, jalan **pg_cron tiap 5 menit** (gak bisa baca Redis).
- Infra Redis udah matang: `core/cache/redis.ts` (`get_redis()` null-safe → fallback PG), `core/cache/session_cache.ts` udah punya `session_cache_refresh_ttl`/`_seed`/`_get`/`_invalidate`. Redis live di prod (kebukti session_get 99% Redis).

---

## 2. Status Saat Ini (UDAH DIKERJAIN, UNCOMMITTED)

| # | Perubahan | File | Dampak | Verifikasi |
|---|---|---|---|---|
| ✅ | **gzip ON** semua request PostgREST | `core/database/supabase.ts` | reads + response `session_refresh` gemuk **−5.7×** | tsc EXIT=0; terukur live 5.7× |
| ✅ | **outbound toast → Redis** (list + ack marker, fallback PG) | `core/database/dal/outbound_messages.ts` | hapus 45.5jt `UPDATE/beat` = **−22% semua request** | tsc EXIT=0 |

Dua-duanya **server-only** (gak sentuh loader), siap deploy. Prod udah ada Redis → outbound→Redis efektif begitu deploy.

---

## 3. Prinsip Arsitektur (acuan semua fase)

> **Apa pun yang kejadian "per user aktif per beberapa detik" — HARAM nyentuh Postgres.** Itu wilayah Redis.

| Layer | Isi | Frekuensi sentuh |
|---|---|---|
| **Postgres (Supabase)** | source of truth durable: accounts, keys, projects, scripts, users, analytics rollup | per-login / per-exec / per-dashboard-view |
| **Redis** | ephemeral: sessions, presence, toasts, nonces, rate-limit | per-beat / realtime |

Tujuan akhir: egress scale sama **executions + logins + dashboard-views**, BUKAN concurrent-session-seconds.

---

## 4. Fase-fase

### FASE 0 — Deploy & verifikasi yang udah jadi (gzip + outbound)
**Tujuan:** konfirmasi turunnya di grafik sebelum sentuh bagian sensitif.
**Aksi:**
1. Commit gzip + outbound→Redis (1 commit, bahasa gaul).
2. Deploy ke VPS (reload, bukan restart — minimize downtime).
3. Pastikan `REDIS_URL` keset di prod (harusnya udah; session_get 99% Redis).
4. Pantau grafik egress Supabase 24-48 jam.
**Verifikasi:** egress/hari turun signifikan (ekspektasi: reads −5.7× + −22% request volume). pg_stat: `UPDATE script_outbound_messages` berhenti naik.
**Risiko:** 🟢 rendah. outbound punya fallback PG; gzip transparan.
**Rollback:** revert 2 file, redeploy.

---

### FASE 1 — Tier 3a: `analytics_hourly` rollup (stop scan raw `activity`)
**Tujuan:** dashboard chart 24-jam berhenti scan raw `activity` (unbounded). Aman + additive.
**Desain:**
- Migrasi **additive**: tabel baru `analytics_hourly` (project_id/script_id, hour bucket, exec_count, by_device, by_executor, dst — agregat kecil). TANPA drop apa pun.
- Populator: **pg_cron** tiap jam agregasi `activity` → `analytics_hourly` (niru pola `analytics-rollup` daily yang udah ada). Atau increment di RPC write-time (lebih real-time, lebih kerja).
- Ubah `core/database/dal/analytics.ts` (query 24h di ~baris 141): baca `analytics_hourly`, BUKAN scan `activity`.
**File:** migrasi SQL baru + `core/database/dal/analytics.ts` + register cron.
**Risiko:** 🟢 rendah. Additive, raw `activity` tetap ada. Worst case chart angka meleset (kosmetik), reversible. Wajib: backup reminder + production guard (additive only).
**Verifikasi:** chart dashboard sama/mirip sebelum-sesudah; pg_stat: query scan `activity` ilang dari hot path.
**Rollback:** balikin query ke scan `activity`; tabel rollup dibiarin (additive).

---

### FASE 2 — Tier 3b: cache payload dashboard di Redis
**Tujuan:** banyak operator polling `/accounts/{id}/details` (60s) → dilayanin cache, bukan re-scan.
**Desain:**
- Bungkus response `accounts_details` controller dengan cache Redis (key per-account, TTL 30-60s). Cache-miss → behaviour sekarang.
- Cek dulu `account_details_cache` yang katanya udah ada (60s) — mungkin tinggal dipastiin kepake/diperluas.
**File:** `controller/v3/accounts/v3.accounts_details.controller.ts` (+ helper cache kalau perlu).
**Risiko:** 🟢 rendah. Basi ≤60s = gak ngaruh (toh polling 60s). Cache-miss fallback aman.
**Verifikasi:** poll kedua dalam TTL = cache hit (gak ada query DB). 
**Rollback:** matiin cache wrapper.

---

### FASE 3 — Tier 1b: session keepalive **throttled-write** (bukan flusher!)
**Tujuan:** heartbeat berhenti nulis PG tiap beat (−~92% dari 45.5jt write `session_refresh`), TANPA risiko false-kick.

**Kenapa BUKAN versi naif (Redis-only + flusher terpisah):** 🔴 purge `DELETE WHERE expires_at < now` jalan di **pg_cron (gak bisa baca Redis), nol grace**. Kalau PG basi → purge hapus sesi hidup → **mass false-kick** (bug yang dulu udah kena, lihat komen `sessions.ts:243-248`). Flusher = single-point-of-failure.

**Desain AMAN — throttled write:**
- Heartbeat tiap beat: `session_cache_refresh_ttl(session_id, ttl)` (Redis EXPIRE) — ini liveness sebenarnya.
- Tulis PG **HANYA kalau** `PG.expires_at - now < THRESHOLD`.
- Tiap PG-write nge-set `expires_at = now + __hb_extend_s` (360s). Jadi PG **selalu ≥ now + THRESHOLD** selama sesi masih beat → **purge gak akan pernah nangkep sesi hidup**.

**Angka konkret (extend=360, beat=20s, purge tiap 300s):**
- `THRESHOLD = 180s` (margin nyaman, > 1 purge interval... cukup absorb 9 beat gagal).
- PG-write: dari tiap beat (20s) → tiap `360-180 = 180s` = **tiap 9 beat** → **−89% write**.
- Bisa lebih agresif: naikin `__hb_extend_s` (Redis pegang liveness halus, PG cuma backstop kasar). extend=900, threshold=300 → write tiap 600s = **−97%**. Trade-off di bawah.

**Penting — presence staleness SAMA kayak sekarang:** sesi mati nge-linger di PG = `last_write + extend`. Hari ini extend=360 → linger ≤6 menit. Throttle dengan extend SAMA → linger ∈ [threshold, extend] = same-or-better. **Gak ada regресi presence** selama extend gak dinaikin. Kalau extend dinaikin buat hemat lebih → sesi mati keliatan "online" lebih lama (knob, kosmetik).

**File:**
- `core/database/dal/sessions.ts` — `session_refresh`: tambah cek "skip PG write kalau TTL masih jauh", tetep refresh Redis. Drop `.select()` jadi minimal (atau re-seed dari row yang udah ada).
- `core/security/session_store.ts` — wrapper `session_refresh`: alirkan expires_at sekarang (dari `__raw_session` yang heartbeat udah load) biar bisa cek threshold tanpa read tambahan.
- `controller/v9/v9.heartbeat.controller.ts` — udah punya `__raw_session.expires_at`, tinggal dipake buat keputusan throttle.

**Invariant yang WAJIB dijaga:**
1. `THRESHOLD > beat_interval × max_retry + jitter` (biar write gagal sementara ke-absorb sebelum PG lapse).
2. Kalau Redis DOWN → heartbeat **balik ke tulis-PG-tiap-beat** (behaviour sekarang). JANGAN sampai Redis-down bikin PG gak ke-update.
3. Extend JANGAN dinaikin tanpa sadar efek presence + telat purge.

**Risiko:** 🟡→🟢 dengan desain di atas. Tanpa flusher, tanpa ubah purge, tanpa vektor false-kick. Sisa residual write (~8-11%) tetep aman.
**Verifikasi:**
- Lokal/staging: jalanin sesi, pastiin heartbeat refresh Redis tiap beat tapi PG `expires_at` cuma ke-update tiap ~180s.
- Pastiin sesi yang berhenti beat tetep ke-purge (gak jadi zombie).
- Pastiin Redis-down → fallback nulis PG tiap beat.
- pg_stat: `UPDATE sessions SET expires_at` turun ~90%.
**Rollback:** balikin `session_refresh` ke tulis-PG-tiap-beat (1 file).

---

### FASE 4 — Cross-cutting Tier 0 sisa (mekanis, aman)
**Tujuan:** beberes egress-tax kecil.
- **Buang `count:'exact'`** di 26 call-site yang totalnya gak kepake → ilangin wrapper COUNT. Audit per-site (yang buat pagination tetep dipertahanin).
- **Narrow hot SELECT** — gak ada `select('*')` di sessions/users hot path; pilih kolom.
**Risiko:** 🟢 rendah (per-site, hati-hati yang pagination). 
**Verifikasi:** tsc + cek pagination masih jalan.

---

### FASE 5 — Masa depan (buat target 100K, opsional/nanti)
- **Tier 2 — WS-as-presence:** socket kebuka = user hidup. Hapus/lebarin heartbeat HTTP. Hilangin 5K req/detik ke VPS sendiri (bukan cuma egress). Butuh fallback HTTP buat executor WS-labil. **Effort gede, dampak struktural.**
- **Tier 1c — presence counter Redis (ZSET):** kalau dashboard-read PG mulai berat. WAJIB ZSET `sess:live` (self-healing via score), BUKAN INCR/DECR (drift). Bisa di-skip selama dashboard tetep baca PG (lazily-fresh).
- **Tier 4 — co-locate DB:** egress Supabase ada KARENA DB remote dari VPS. Read-replica deket VPS / private networking / self-host Postgres buat hot data → trafik DB↔app berhenti ditagih egress. **Lever ultimate, keputusan infra.**

---

## 5. Risk Register & Invariant

| Risiko | Fase | Mitigasi |
|---|---|---|
| 🔴 Mass false-kick (purge hapus sesi hidup) | 3 | Throttled-write jaga PG ≥ now+threshold; JANGAN versi flusher; Redis-down → fallback PG-per-beat |
| 🟡 Toast ke-skip pas Redis flap | (done) 1a | WS `notify_shutdown` real-time + fallback PG; operator bisa re-enqueue |
| 🟡 Chart analytics meleset pas cutover | 1 | Additive (raw activity tetap ada), reversible |
| 🟡 Counter presence drift | 5 (1c) | Pakai ZSET, bukan INCR/DECR; atau skip (baca PG) |
| 🟢 Dashboard basi ≤60s | 2 | Dapat diterima (polling 60s) |

**Invariant global:** setiap konsumen Redis WAJIB null-safe → fallback PG (pola `get_redis()` codebase). Redis mati ≠ app mati.

---

## 6. Urutan Eksekusi (rekomendasi)

```
FASE 0  Deploy + verify gzip & outbound        ← konfirmasi turun dulu
  ↓
FASE 1  analytics_hourly rollup (Tier 3a)       ← aman, additive, impact gede
FASE 2  cache payload dashboard (Tier 3b)       ← aman
  ↓
FASE 3  session throttled-write (Tier 1b)       ← sensitif, desain aman, verify ketat
  ↓
FASE 4  count:'exact' + narrow select           ← beberes
  ↓
FASE 5  WS-presence / co-locate (100K)          ← struktural, nanti
```

**Target setelah Fase 0-3:** heartbeat hampir 100% lepas Supabase. Egress turun **>10×** (gzip 5.7× pada reads + −44% request volume dari 2 write heartbeat). Fase 5 yang bikin egress *flat* pas user naik ke ratusan ribu.

---

## 7. Estimasi Effort

| Fase | Effort | Sentuh loader? | DB migrasi? |
|---|---|---|---|
| 0 | XS (commit+deploy+monitor) | ❌ | ❌ |
| 1 | M (migrasi + cron + query) | ❌ | ✅ additive |
| 2 | S (cache wrapper) | ❌ | ❌ |
| 3 | M (throttle + verify ketat) | ❌ | ❌ |
| 4 | S (audit 26 site) | ❌ | ❌ |
| 5 | L (struktural) | ✅ (WS) | mungkin |
