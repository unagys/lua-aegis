# Debug & Activity Observability — Redis store + Discord DM

- Tanggal   : 2026-06-24
- Paket     : `lua-aegis/` (Next.js server)
- Status    : Design disetujui, siap masuk plan implementasi
- Singkatan : "DM" = direct message Discord ke owner

---

## 1. Tujuan

Tambahin lapisan observability biar gampang debugging kalau ada error. Dua hal yang diminta:

1. **Simpen semua aktivitas ke Redis** — debug/activity log buat AD Reward, API, dashboard (sisi backend), dan error global. Ringan, fire-and-forget, nggak ganggu request path.
2. **DM file JSON ke owner** tiap ada error / warn / kejadian penting ke Discord user `1118453649727823974`. Khususnya kasus inti: **user ad-reward yang keliatan legit tapi gagal claim / ke-detect tampering** — owner pengen tau.

Prinsip: yang masuk Redis = **semua**; yang nge-DM = **subset high-signal aja** (biar nggak kebanjiran sampah bot).

---

## 2. Arsitektur — dua lapis

```
                       debug_event(input)         <- satu pintu masuk
                              │
              ┌───────────────┴───────────────┐
              ▼                               ▼
     [ Lapis Redis: SEMUA ]          [ Lapis DM: subset ]
   capped list dbglog:*            severity = error | warn
   pola niru core/cache/exec_log   + lolos gate anti-spam
   (LPUSH/LTRIM/PUBLISH)           → file JSON ke owner
```

- **Lapis Redis** — niru pola yang udah ada di `core/cache/exec_log.ts` (LPUSH + LTRIM cap + PUBLISH). Null-safe: kalau `get_redis()` balik `null`, langsung no-op tanpa error.
- **Lapis DM** — cuma `severity ∈ {error, warn}` yang lanjut ke DM. `notable` (aktivitas rutin) → Redis doang. Sebelum kirim, lewat gate dedup biar 1 endpoint jebol nggak ngirim ratusan DM.

`debug_event(...)` **nggak pernah throw** dan **nggak pernah nge-block** request path — semua kerja berat (Redis write, DM) jalan async fire-and-forget.

---

## 3. Modul & file baru

Folder baru `core/observability/` (file kecil-kecil, high-cohesion — sesuai coding style):

| File | Tugas | Depend ke |
|---|---|---|
| `debug_types.ts` | Tipe bersama: `debug_severity`, `debug_domain`, `debug_event_input`, `debug_record`. | — |
| `debug_event.ts` | API publik `debug_event(input)`. Bangun record (+ ts + requestid), tulis ke Redis, putusin perlu DM apa nggak. Entry-point satu-satunya. | `debug_types`, `debug_redis_store`, `debug_dm_policy`, `debug_dm` |
| `debug_redis_store.ts` | Tulis/baca Redis: LPUSH ke `dbglog:events` + `dbglog:<domain>`, LTRIM cap, PUBLISH `dbglog:new`. Plus `read_debug_events()` buat kebutuhan baca nanti. | `core/cache/redis` |
| `debug_dm_policy.ts` | Gate anti-spam: hitung signature event, dedup pakai `SET NX EX`, balikin keputusan kirim/skip + jumlah yang ke-suppress. | `core/cache/redis` |
| `debug_dm.ts` | Transport Discord: buka DM channel (cache id-nya), kirim pesan + file JSON via multipart, pakai pool `DISCORD_BOT_TOKEN` yang udah ada, throttle global, fallback channel. | reuse token pool |

File lain yang disentuh:

| File | Perubahan |
|---|---|
| `instrumentation.ts` (root `lua-aegis/`, **baru**) | Export `onRequestError` → panggil `debug_event` buat tiap unhandled server error. |
| `controller/v3/rewards/v3.rewards_public.controller.ts` | Colok `debug_event(...)` di titik Tier 1 + Tier 2 (lihat §7). |
| `lib/env.ts` + `.env.example` | Tambah env baru (lihat §9). |

---

## 4. API `debug_event`

```ts
// core/observability/debug_types.ts

export type debug_severity = 'error' | 'warn' | 'notable'
export type debug_domain   = 'adreward' | 'api' | 'dashboard' | 'auth' | 'system'

export interface debug_identity {
  discord_id  ?: string | null
  visitor_id  ?: string | null
  user_id     ?: string | null
  reward_id   ?: string | null
  click_token ?: string | null
  key_prefix  ?: string | null    // 12 char pertama, JANGAN full key
  ip_hash     ?: string | null    // hash, JANGAN IP mentah
}

export interface debug_event_input {
  severity  : debug_severity
  domain    : debug_domain
  event     : string                       // kode mesin, contoh 'adreward.velocity_fail'
  message  ?: string                       // ringkasan human-readable
  endpoint ?: string                       // route/path
  code     ?: string                       // error code (VELOCITY_FAIL) / HTTP status
  identity ?: debug_identity
  context  ?: Record<string, unknown>      // ekstra: checkpoints_done, elapsed_s, had_oauth, probes, stack, dll
}

export interface debug_record extends debug_event_input {
  ts        : number
  requestid : string
}
```

```ts
// core/observability/debug_event.ts
export function debug_event(input: debug_event_input): void
```

Alur internal `debug_event`:
1. Bangun `debug_record` = `input` + `ts: Date.now()` + `requestid: crypto.randomUUID()`.
2. `void debug_redis_store.write(record)` — fire-and-forget ke Redis.
3. Kalau `record.severity === 'notable'` → selesai (Redis only).
4. Kalau `error|warn` → `debug_dm_policy.should_dm(record)`. Kalau lolos → `void debug_dm.send(record, suppressed_count)`.
5. Semua dibungkus try/catch internal → **nggak pernah throw ke caller**.

---

## 5. Redis store

Pola niru `core/cache/exec_log.ts`.

| Key | Tipe | Cap / TTL | Isi |
|---|---|---|---|
| `dbglog:events` | LIST | LTRIM 0..1999 (cap 2000) | Semua record (JSON), terbaru di depan |
| `dbglog:<domain>` | LIST | LTRIM 0..999 (cap 1000) | Record per-domain buat filter cepet |
| `dbglog:new` | pub/sub | — | PUBLISH `{ kind:'debug', record }` (buat operator dashboard nanti) |
| `dbglog:dm:chan` | STRING | persist | Cache DM channel id (hindari buka DM tiap kirim) |
| `dbglog:dm:dedup:<sig>` | STRING | EX = `DEBUG_DM_DEDUP_S` | Penanda dedup DM (SET NX) |
| `dbglog:dm:supp:<sig>` | STRING | EX = `DEBUG_DM_DEDUP_S` | Counter event yang ke-suppress dalam window |

Builder key pakai prefix `__double_underscore` (konvensi repo), contoh `const __KEY_EVENTS = 'dbglog:events'`.

---

## 6. DM transport + anti-spam

### 6.1 Transport (`debug_dm.ts`)
1. **Buka DM channel** (sekali, lalu cache): `POST https://discord.com/api/v10/users/@me/channels` body `{ recipient_id: DEBUG_DM_DISCORD_ID }`, header `Authorization: Bot <token>`. Token = **terdesignasi** `DEBUG_DM_BOT_TOKEN` kalau di-set, kalau nggak fallback ke token pertama pool `DISCORD_BOT_TOKEN`. (Sengaja BUKAN round-robin: DM butuh bot yang se-guild sama owner; round-robin bisa kepilih bot yang nggak se-guild → buka DM gagal.) Simpen `channel.id` ke `dbglog:dm:chan`.
2. **Kirim pesan + file**: `POST https://discord.com/api/v10/channels/<id>/messages` `multipart/form-data`:
   - `payload_json` = `{ content: "<ringkasan 1 baris: severity · domain · event · code>" }`
   - `files[0]` = file `debug_<domain>_<event>_<ts>.json` (isi = `debug_record` pretty-print)
3. Timeout 5s, fire-and-forget. Gagal → ditelan (di-log balik ke Redis sebagai `system/debug.dm_failed`, **tanpa** rekursi DM).

### 6.2 Anti-spam (`debug_dm_policy.ts`)
- **Signature** = hash dari `domain + event + code + identity-utama` (discord_id ?? visitor_id ?? ip_hash ?? endpoint).
- `SET dbglog:dm:dedup:<sig> 1 NX EX <DEBUG_DM_DEDUP_S>`:
  - kalau **berhasil di-set** (belum ada) → boleh DM.
  - kalau **udah ada** → skip DM, `INCR dbglog:dm:supp:<sig>` (dihitung doang).
- Pas window berikutnya signature yang sama DM lagi, dan ikut bawa `suppressed_count` dari window sebelumnya biar owner tau "kejadian ini terjadi N× sejak DM terakhir".
- **Throttle global** (jaring kedua): minimal interval antar-DM apa pun (mis. token-bucket sederhana in-proc) biar nggak nabrak rate-limit Discord pas banyak signature beda barengan.

### 6.3 Fallback
- Kalau buka DM gagal (bot nggak se-guild / DM ketutup): kalau `DEBUG_DM_FALLBACK_CHANNEL_ID` di-set → kirim ke channel itu; kalau nggak → cuma ke-log di Redis.

**Asumsi**: bot (pemilik token) se-guild sama owner & DM owner kebuka. Kalau nggak, pakai fallback channel.

---

## 7. Titik trigger ad-reward (Tier 1 + Tier 2)

Semua di `controller/v3/rewards/v3.rewards_public.controller.ts`. Severity `warn` (user-impacting, bukan crash).

### Tier 1 — udah ada progress, lalu gagal di tahap akhir
Gate "had_progress" = click ketemu **dan** (`completion_count >= 1` **atau** checkpoint idx >= 2).

| Titik (handler) | Kondisi | `event` |
|---|---|---|
| `handle_finish` | `VELOCITY_FAIL` | `adreward.velocity_fail` |
| `handle_callback_opaque` | hard-probe `BLOCKED` (`hard:<probe>`) | `adreward.callback_hard_probe` |
| `handle_callback_opaque` | provider `verify_completion` gagal | `adreward.provider_verify_fail` |
| `handle_finish` | Discord re-check gagal (`DISCORD_SERVER_REQUIRED` / `DISCORD_TAG_REQUIRED`) | `adreward.finish_discord_recheck` |
| `handle_finish` | `NO_SCRIPT` / `INTERNAL` (extend gagal, insert gagal) | `adreward.finish_internal` |

Context yang dibawa: `checkpoints_done`, `total_checkpoints`, `elapsed_s`, `probes[]`, `had_oauth`, `intent`.

### Tier 2 — udah OAuth login tapi kena block config di `/start`
Gate: cuma kalau `discord_user_id` ada (user udah OAuth).

| Kondisi di `handle_start` | `event` |
|---|---|
| `VPN_BLOCKED` / `FRAUD_SCORE_HIGH` | `adreward.start_vpn_blocked` |
| `INCOGNITO_BLOCKED` | `adreward.start_incognito_blocked` |
| `ADBLOCK_BLOCKED` | `adreward.start_adblock_blocked` |
| `COUNTRY_BLOCKED` | `adreward.start_country_blocked` |
| `BROWSER_BLOCKED` | `adreward.start_browser_blocked` |

Context: `vpn_score`, `country_code`, `browser`, `is_incognito`, signal adblock.

> Catatan: blok yang jelas-jelas bot/abuser (hard-UA bot signal, udah ke-blacklist) **nggak** nge-DM — masuk Redis sebagai `notable` aja kalau perlu, atau nggak sama sekali (biar hemat).

---

## 8. Jaring error global (`instrumentation.ts`)

```ts
// lua-aegis/instrumentation.ts
export async function onRequestError(err, request, context) {
  debug_event({
    severity : 'error',
    domain   : 'api',
    event    : 'unhandled',
    message  : (err as Error)?.message,
    endpoint : request?.path,
    context  : {
      stack       : truncate((err as Error)?.stack, 4000),
      router_kind : context?.routerKind,
      route_path  : context?.routePath,
      render_type : context?.renderSource,
    },
  })
}
```

Cakupan & batasan (didokumentasiin biar jelas):
- ✅ Nangkep **unhandled throw** di App Router route handler, server component, server action.
- ⚠️ **Nggak** nangkep error yang udah di-`catch` controller lalu balik `err_response('...', 'INTERNAL')` — itu nggak bubble. Buat 5xx yang di-handle, pakai colokan manual `debug_event(...)` di titik yang penting (ad-reward udah dicakup Tier 1; sisanya on-demand).
- ⚠️ **Nggak** nangkep error di `middleware.ts` dan di layer WebSocket `server.ts` (di luar Next handler) — kalau perlu, colok manual.
- 🔎 Perlu diverifikasi pas implementasi: `instrumentation.ts` ke-load barengan custom `server.ts` (`app.prepare()`).

---

## 9. Config (env — nggak hardcode)

Daftar di `.env.example` + validasi/parse di `lib/env.ts` (ikut pola env yang ada).

| Env | Default | Fungsi |
|---|---|---|
| `DEBUG_DM_ENABLED` | `1` | Kill-switch global lapis DM (`0` = Redis only) |
| `DEBUG_DM_DISCORD_ID` | `1118453649727823974` | User target DM |
| `DEBUG_DM_BOT_TOKEN` | *(kosong)* | Token bot terdesignasi buat DM (yang se-guild sama owner). Kosong → token pertama pool `DISCORD_BOT_TOKEN` |
| `DEBUG_DM_FALLBACK_CHANNEL_ID` | *(kosong)* | Channel fallback kalau buka DM gagal |
| `DEBUG_DM_DEDUP_S` | `600` | Window dedup per-signature (detik) |
| `DEBUG_DM_MIN_INTERVAL_MS` | `1500` | Interval minimal antar-DM (throttle global) |

Token DM **reuse** `DISCORD_BOT_TOKEN` pool yang udah ada — nggak ada token baru.

---

## 10. Keamanan

- **Nggak ada secret mentah** di Redis maupun file JSON: `script_key` → `key_prefix` (12 char), IP → `ip_hash` (HMAC, ikut `audit.ts`). Discord token nggak pernah masuk record.
- File JSON cuma dikirim ke owner (atau fallback channel internal) — bukan surface user.
- DM gagal nggak boleh rekursi (`debug.dm_failed` di-log ke Redis, nggak nge-DM lagi).
- `debug_event` nggak boleh ganggu auth/claim path: semua di-bungkus try/catch, fire-and-forget, null-safe pas Redis mati.

---

## 11. Konvensi yang diikuti

- `snake_case` identifier/file; file di-dot-suffix sesuai peran (`debug_event.ts`, `debug_types.ts`).
- Konstanta modul prefix `__double_underscore`.
- Komen singkat `// - en comment - \\`, nggak ada separator `////`.
- `console.error` buat diagnostic yang mau kelihatan di prod (removeConsole strip `log/warn/info`).
- Copy user-facing: N/A (ini internal/owner-only) — `content` DM boleh English ringkas.
- Import pakai alias (`@core/...`), nggak relative `../../`.

---

## 12. Rencana test

- **Unit** — `debug_dm_policy.should_dm`: dedup (kedua kali skip + counter naik), TTL window reset.
- **Unit** — `debug_event`: routing severity (`notable` nggak nyentuh DM; `error/warn` nyentuh), nggak throw walau Redis `null`.
- **Unit** — `debug_redis_store`: LPUSH + LTRIM cap kepanggil, JSON valid, baca balik utuh.
- **Integration (mock fetch)** — `debug_dm.send`: buka DM → cache id → multipart kebentuk bener (ada `payload_json` + `files[0]`); fallback channel kepakai pas buka DM gagal.
- **Manual** — trigger `VELOCITY_FAIL` & start-VPN-block (OAuth) di staging → cek 1 DM masuk + isi file JSON.

---

## 13. Di luar scope (phase 2, kalau perlu)

- Capture error client-side dashboard (React error boundary + endpoint beacon) — sengaja ditunda (keputusan: server-side dulu).
- UI operator buat baca `dbglog:*` (channel `dbglog:new` udah disiapin biar gampang nyusul).
- Persist debug record ke Postgres (sekarang Redis-only, ephemeral capped).

---

## 14. Daftar file (ringkas)

Baru:
- `core/observability/debug_types.ts`
- `core/observability/debug_event.ts`
- `core/observability/debug_redis_store.ts`
- `core/observability/debug_dm_policy.ts`
- `core/observability/debug_dm.ts`
- `instrumentation.ts`
- test files terkait

Diubah:
- `controller/v3/rewards/v3.rewards_public.controller.ts` (colok Tier 1+2)
- `lib/env.ts`
- `.env.example`
