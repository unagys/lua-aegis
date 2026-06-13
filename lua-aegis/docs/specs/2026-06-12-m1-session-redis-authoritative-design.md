# M1 — Session Store Redis-Authoritative (impl spec)

**Tanggal:** 2026-06-12
**Status:** Design (siap eksekusi, BELUM diimplementasi)
**Konteks:** lanjutan [2026-06-12-regional-auth-eu-us-design.md]. Pilot M5 us2 udah LIVE (app node) tapi win parsial — `init`/`start` masih cross-region. M1 = bikin session WRITE lokal di Redis regional → ngebuka win besar. **Hot path: bug = total auth down.** Kerjain fokus, flag-gated, SG-first.

---

## 1. Flag

`SESSION_REDIS_AUTH` — dibaca **langsung dari `process.env`** (BUKAN `@/lib/env`), karena modul ini ke-import transitif ke server.ts (custom server) yg evaluasi import graph SEBELUM Next load .env (lihat bug boot-crash REGIONAL_AUTH). Default OFF = perilaku PG-authoritative hari ini, byte-identical.

```ts
// core/security/session_redis_flag.ts (leaf, no @/lib/env)
export function is_session_redis_auth(): boolean { return process.env.SESSION_REDIS_AUTH === '1' }
```

## 2. Data model (reuse yg udah ada)

`session_cache.ts` udah nyimpen full `session_row` di Redis key `sess:row:<id>` (JSON, TTL=expires_at). M1 = jadiin ini **authoritative** (bukan cache). Saat flag ON: Redis = truth, PG = async mirror buat dashboard.

## 3. Ops (Redis-authoritative saat flag ON, fallback PG saat OFF)

Semua di `core/security/session_store.ts` (+ route direct `sessions_dal.*` call sites lewat session_store). Mirror semantik DAL 1:1:

| Op | Redis-auth behavior | Async PG mirror |
|---|---|---|
| `session_create` | SET `sess:row:<id>` TTL=30s, started=false, executions=0 | INSERT (fire-forget) |
| `session_get` | GET (authoritative, NO PG fallback utk live), cek expires_at>now | — |
| `session_start` | GET→set started/exec=1/expires_at, SET TTL=150s | UPDATE |
| `session_refresh` | EXPIRE `sess:row:<id>` + patch expires_at di row | UPDATE **throttled** (jangan tiap beat — tiap Nth/30s, biar dashboard+purge gak terlalu basi) |
| `session_set_metadata` | GET→merge patch (drop-null) + place_id→col, SET | UPDATE |
| `session_set_binding` | GET→set bound_ip/hwid/executor, SET | UPDATE |
| `session_check_binding` | GET, constant-time compare bound_* | — |
| `session_force_expire` | DEL `sess:row:<id>` | UPDATE expires_at=past |
| `session_delete_by_id` | DEL | DELETE |
| `session_clear_ws_token` | GET→strip ws_token, SET | UPDATE |

WS-tick (server.ts, 25s) = session_get + session_refresh → dua-duanya Redis-lokal (cepet, nol PG per tick).

## 4. Global invariant (strict limit — WAJIB tetep akurat, anti-bypass)

`sessions_active_count_by_user_project` + `user_has_active_session_other_ip` di-hitung dari tabel PG `sessions`. Kalau session pindah ke Redis + mirror async → PG basi → **bypass limit**. Fix: **index aktif-session global di SG-Redis** (single source lintas-region):

- Key: sorted-set `limit:<project_id>:<user_id>`, score=expires_at, member=session_id. Companion hash `limitip:<...>` member→ip_hash buat other-ip check.
- `session_start` (started=true): ZADD ke **SG-Redis** (cross-region 1 op, di start path). + simpen ip_hash.
- `force_expire`/`delete`: ZREM.
- init limit check: ZCOUNT (score>now) = count; ZRANGEBYSCORE + cek ip_hash = other-ip. **Cross-region read ke SG-Redis = "1 SG check at init"** yg user setujui.
- **Reaper**: periodik `ZREMRANGEBYSCORE 0 now` (natural-expiry gak ada event). Over-count sampai di-reap = **fail-safe** (gak pernah under-count → gak ada bypass; paling nolak 1 sesi legit beberapa menit = aman).
- SG-Redis index = koneksi TERPISAH dari Redis lokal (storage session). Box regional connect ke SG-Redis cuma buat index ini.

## 5. Async write-back (Redis→Supabase-SG)

Fire-and-forget mirror tiap mutasi (create/start/metadata/binding/force_expire/delete) ke Supabase-SG buat dashboard. Eventually-consistent. Refresh di-throttle. Gagal mirror = non-fatal (Redis tetep authoritative; reconcile periodik).

## 6. Yang M1 TIDAK fix (jujur — butuh milestone lain)

- `resolve_key` (init) tetep cross-region ke Supabase-SG (key resolution, timing-floor, gak di-cache). → init masih bayar ~1 cross-region. **M1.5 = regional key cache** (replikasi key + pub/sub invalidation, pakai infra M2).
- `user_try_track_roblox_uid` (start) = RPC cross-region. → start masih bayar ~1. Bisa di-defer/async-kan (hati-hati: rbx limit).

Jadi M1 ngilangin cross-region SESSION writes (create/start/refresh). Win penuh init/start butuh M1 + M1.5 (key) + rbx handling.

## 7. Rollout (SG-first, reversible)

1. Land kode flag-OFF → tsc + smoke + `next build` clean. Zero behavior change.
2. **SG-first**: `SESSION_REDIS_AUTH=1` di SG DOANG. Sessions SG jadi Redis-auth (Redis SG co-located, blast kecil). Validasi: auth jalan, dashboard liat session (write-back), limit ke-enforce, gak ada session loss pas Redis reload (AOF on). **Soak berhari-hari.**
3. Stabil → aktifin us2 (sesi us2 Redis-lokal-auth → session ops lokal). SG-Redis index handle strict limit.
4. eu2.
5. Rollback tiap step: flag OFF + reload → balik PG-authoritative instan.

## 8. Risiko

- **Durability**: Redis AOF WAJIB on tiap box (us2 udah). Redis reload → sesi region itu ilang → user re-auth. Blast 1 region.
- **SG-Redis index down**: init limit check gagal → **fail-closed** (tolak sesi baru) atau degrade per-region — putuskan saat impl. Fail-closed lebih aman.
- **Write-back lag**: dashboard eventual-consistent (oke).
- **Hot-path correctness**: tiap op kudu mirror semantik DAL persis (TTL floor 30s, started-gating, metadata drop-null, ghost-prevention via DEL). Test ketat + SG-first soak WAJIB sebelum customer.

## 9. Test plan (sebelum SG-first)

- Unit: tiap op Redis-auth = output identik sama versi PG (create/get/start/refresh/metadata/binding/force_expire).
- Integration: full v9 flow (init→start→heartbeat→serve) flag-ON vs flag-OFF = identik.
- Limit: 2 sesi beda IP/instance → ke-reject sesuai limit (index SG-Redis).
- Durability: kill+restart Redis → cek sesi survive (AOF) / hilang gracefully (re-auth, bukan crash).
- Reaper: sesi expire tanpa event → index ke-trim, count akurat.
