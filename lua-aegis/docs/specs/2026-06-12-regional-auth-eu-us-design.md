# Regional Auth EU/US — Design Spec

**Tanggal:** 2026-06-12
**Status:** Design (belum implementasi)
**Tujuan:** Bikin auth loader v9 buat customer region EU & US jadi cepat — pindahin compute auth ke box regional, bukan proxy balik ke origin SG.

---

## 1. Masalah

Customer EU/US slow pas auth loader karena tiap step bayar RTT lintas benua ke Singapore.

**Fakta terkonfirmasi:**
- Supabase project `qyqymudmsayyjsgnrjhy` (ATOMICALS) ada di region **`ap-southeast-1` (Singapore)** — co-located sama origin VPS Hostinger. Jadi DB round-trip **BUKAN** masalahnya.
- Relay node `us1-auth` / `eu1-auth` saat ini cuma **reverse-proxy ke origin SG** (metric `auth` di `controller/v3/system/v3.system_stats.controller.ts:38` = "node→SG→balik"). Compute + crypto + DB semua di SG.
- Script blob 500KB **udah edge-served** (`__cdn_preload` di `loader.template.lua:5291` narik dari R2/Cloudflare cache SEBELUM auth). Jadi pengiriman script bukan bottleneck.

**Backhaul SG yang sequential pas cold-boot (yang bikin slow):**

| Step | Loader fn | Kenapa serial |
|---|---|---|
| `/server/sync` | `__sync_nodes` (`loader.template.lua:5288`) | loader butuh node + clock sebelum apa-apa |
| `/api/v9/auth/init` | `__auth_init` (`:5305`) | butuh clock ter-sync |
| `/api/v9/auth/start` | `__auth_start` (`:5307`) | butuh session dari init |

3 backhaul × ~150-250ms = **~0.6-1s pure network** sebelum script jalan.

**Catatan penting — init→start TIDAK boleh digabung:** ada anti-tamper sweep di antara keduanya (`loader.template.lua:4189-4206`); `cdn_key` sengaja ditahan sampai `start` biar hook pas `init` gak ikut nyolong cdn_key. Jadi solusinya bikin step ini **cepat (edge-local)**, BUKAN **lebih sedikit**.

---

## 2. Goal & Non-Goal

**Goal:**
- EU/US: `sync` + `start` + `heartbeat` + `script_serve` jalan **100% lokal** di box regional.
- `init` cuma 1 query ke Supabase-SG (limit count) — sisanya lokal.
- Target: 3 backhaul → **1**.

**Non-Goal:**
- Gak ngutak-ngatik delivery script blob (udah edge-cached).
- Gak gabungin init+start (security regression).
- Gak ganti geo-routing (`select_geo_nodes` udah bener).

---

## 3. Keputusan yang udah dikunci (dari brainstorm)

1. **Substrate:** Regional VPS + datastore (bukan Cloudflare Workers, bukan tetap-proxy). Relay jadi **compute node beneran**.
2. **Regional store = Redis** (bukan full Postgres replica). Session jadi **Redis-authoritative regionally** + mirror async ke Supabase-SG buat dashboard.
3. **App:** deploy Next app yang **SAMA** ke tiap region (reuse semua controller v9). Bukan microservice baru. Middleware udah batasi auth-host ke path v9 (`middleware.ts:34-78`).
4. **Limit consistency: strict global.** `init` nembak **1 query ke Supabase-SG** buat hitung sesi aktif global. Ban via **Redis pub/sub** (lokal, near-real-time).

---

## 4. Arsitektur

### 4.1 Prinsip inti

- **Session-affinity:** loader sticky ke 1 node per sesi (`__resolved_base_url` di-set sekali di `__sync_nodes`, dipakai init/start/heartbeat/serve). Jadi **tiap region punya sesinya sendiri** — gak perlu replikasi sesi lintas-region.
- **Direct-to-Supabase:** box regional ngomong **langsung** ke Supabase-SG (bukan lewat SG VPS) buat: (1) limit-count blocking di init, (2) cache-miss key/project read, (3) write-back async. SG VPS cuma jadi salah satu region (yang co-located sama Supabase) + host dashboard.

### 4.2 Komponen per box regional (US, EU, SG)

| Komponen | Peran |
|---|---|
| Next app (v9 slice) | `sync/init/start/heartbeat/serve` jalan lokal |
| **Regional Redis** | sessions (authoritative regionally) + nonces + cache key/project |
| Crypto secrets | AK1 / BS_SECRET lokal per box (via secret manager, BUKAN copy `.env`) |
| Supabase-SG client | cache-miss read + limit-count (blocking) + write-back (async) |

### 4.3 Data flow per step (EU user → EU box)

```
sync       → 100% lokal (edge clock + node list)
init       → key-resolve (Redis → miss → Supabase-SG)
             ban-check  (Redis, pub/sub-invalidated)
             limit-count → 1 query Supabase-SG  [BLOCKING ~150ms]
             session-create (Redis)
             nonce (Redis)
             → write-back session record ke Supabase-SG (async)
start      → session-read (Redis), bind, cdn_key (crypto lokal), nonce (Redis)
             → write-back exec counter (async)
heartbeat  → session refresh (Redis) — 100% lokal
serve      → session-read (Redis) + cdn_key (blob udah edge) — 100% lokal
```

**Hasil: 3 backhaul → 1** (cuma limit-count di init).

---

## 5. Konsistensi data

### 5.1 Keys / projects / users (master di SG)

- Master of record = Supabase-SG (dashboard yang nulis: create key, edit project, ban).
- Box regional baca dari **Redis cache-aside**: hit lokal → pakai; miss → fetch Supabase-SG → cache.
- **Invalidation:** mutasi di SG publish **Redis pub/sub** ke semua region → drop/refresh entry. + **TTL 60s** safety-net kalau ada event pub/sub yang ke-miss.

### 5.2 Ban / revocation (security-critical)

- Ban di-push via pub/sub → regional Redis near-real-time (revocation cepat penting buat anti-leak / anti-cheat).
- Regional box baca ban dari Redis lokal (gak nembak SG tiap init).

### 5.3 Account / instance limit (strict global)

- Hitungan sesi aktif per-user = **authoritative di Supabase-SG**.
- `init` nembak **1 query COUNT** ke Supabase-SG (indexed, server-side cepat; cost-nya cuma RTT EU→ap-southeast-1).
- Nol bypass. Trade-off: init masih bayar 1 RTT (~150ms). Bisa di-evolve ke replicated-counter (fully local) nanti kalau perlu.

### 5.4 Write-back (regional → SG, async)

- Fire-and-forget langsung ke Supabase-SG: session record, exec counter, activity log, fingerprint.
- Off critical-path → gak ngaruh latency user.
- Dashboard **eventually-consistent** (lag kecil, acceptable).

---

## 6. Failure & failover

- **Region / Redis down** → loader geo-failover ke node lain (mekanisme race + drained-node udah ada di `select_geo_nodes` + loader node-pick).
- **Sesi in-flight di region mati** → ilang dari Redis regional → loader re-auth di node baru (resume-path / fresh init+start, `loader.template.lua:5294-5308`).
- **Cross-region mid-session** (IP pindah region) → region baru gak punya sesi di Redis lokal → fallback baca session record yang udah di-write-back ke Supabase-SG (lambat tapi bener), atau treat sebagai re-auth.
- **Supabase-SG down** → init limit-count gagal → fail-closed (atau degrade ke per-region limit sementara? — putuskan di implementasi).

---

## 7. Security (review wajib — `security-reviewer`)

- **Secret distribution:** AK1/BS di 3 box. WAJIB secret manager / sealed env, BUKAN `.env` copy (audit 2026-06-12 baru flag `.env.bak` sprawl + app-as-root). Ini multiply surface ×3 — perlu disiplin.
- **Ban-propagation latency:** verifikasi pub/sub delay sub-detik; fallback TTL jangan kepanjangan.
- **Cache-invalidation correctness:** key edit/revoke harus konsisten lintas region (race antara pub/sub + TTL).
- **Cross-region session fallback:** jangan jadi auth-bypass (session record dari write-back harus tetap kebinding HWID/IP).
- **Nonce regionality:** nonce di-issue + consume di box yang sama (loader sticky) → regional Redis cukup; gak ada replay lintas-region krn nonce gak share.

---

## 8. Ops & biaya

- **+2 box always-on** (US, EU) compute + **2 Redis**. SG box udah ada (Hostinger).
- Relay AWS free-tier (expire **2026-12-11**, lihat `app/(dashboard)/sync/system/page.tsx:174`) → **upgrade ke paid compute** atau pindah provider sebelum tanggal itu. Re-arsitektur ini sekalian nutup cliff itu.
- Monitoring: tab `/sync/system` udah nge-track node health + `/node-metrics` per region — extend buat regional Redis health + write-back lag + cache hit-rate.

---

## 9. Rollout / dekomposisi (buat writing-plans)

Gede — pecah jadi milestone yang masing-masing shippable:

1. **M1 — Redis session store abstraction.** Carve `session_store` jadi backend-agnostic (Redis-authoritative regionally + async PG mirror). Saat ini PG-authoritative + optional Redis cache. Ini fondasi.
2. **M2 — Key/project cache + pub/sub invalidation.** Cache-aside regional + invalidation channel dari SG (extend pola `project_settings` Redis cache yang udah ada).
3. **M3 — Limit-count carve-out.** `init` query limit langsung ke Supabase-SG (sisanya lokal); ban via pub/sub.
4. **M4 — Write-back pipeline.** Async regional → Supabase-SG (session/counter/activity/fingerprint).
5. **M5 — Regional deploy + config.** Deploy app sama ke US/EU box, regional Redis, secret manager, geo-routing verify, failover test.
6. **M6 — Observability.** Regional Redis health + write-back lag + cache hit-rate di `/sync/system`.

Tiap milestone: tsc clean + `security-review` + `code-review` + `simplify` (per CLAUDE.md).

---

## 10. Open questions / risiko

- **Supabase-SG down behavior** di limit-count: fail-closed vs degrade-to-per-region (§6).
- **Secret manager pilihan** (Vault / SOPS / cloud secret store) — perlu diputusin (jangan `.env` sprawl).
- **`session_store` refactor** (M1) nyentuh hot-path auth — risk regresi tinggi, butuh test ketat + staged rollout (SG dulu, baru US/EU).
- **Biaya bulanan** 2 box + 2 Redis + (mungkin) paid compute pengganti AWS free-tier — perlu angka.
