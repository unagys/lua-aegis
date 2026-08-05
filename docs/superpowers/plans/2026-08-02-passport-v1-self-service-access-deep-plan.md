# Passport v1 — Self-Service Access: Deep E2E Implementation Plan

- Tanggal: 2026-08-02
- Status: PLANNING (belum ada implementasi)
- Sumber kebenaran: Linear project [Lua Aegis Passport v1 — Self-Service Access](https://linear.app/brynz/project/lua-aegis-passport-v1-self-service-access-5f9051419e4b) (33 issues BRY-39..BRY-71, semua Todo) + doc Linear "Passport — Full System dan Implementation Plan"
- Catatan: project Linear lama "Lua Aegis Passport" (commerce/keyless) sudah Canceled — jangan pakai issue-nya sebagai acuan.

---

## 1. Ringkasan

Passport v1 = portal self-service buyer, login Discord, terpisah total dari seller dashboard. Buyer bisa:

1. Lihat semua whitelist miliknya lintas project (by `discord_id`).
2. Lihat detail satu whitelist: status, expiry, akun Roblox, session aktif.
3. Reset HWID (policy seller existing, tanpa rule drift).
4. Close session loader miliknya.
5. Remove/replace akun Roblox (kalau seller opt-in).

Non-goal v1: checkout, claim order, keyless activation, raw key reveal, seat/gift/entitlement.

Guardrail keras (ada di setiap issue Linear):
- Loader v9 tetap enforcement plane; Passport tidak membuat keyless protocol.
- Tidak boleh mengekspos raw key, fingerprint, IP, atau session secret.
- Mutation sensitif wajib fresh reauth + CSRF + rate limit + idempotency + audit.

---

## 2. Temuan audit codebase (fakta yang mengubah/menajamkan plan)

Semua sudah diverifikasi langsung di source, bukan asumsi.

### 2.1 v9 TIDAK mencatat Roblox UID sama sekali (P0 utama)

- `controller/v9/v9.auth_start.controller.ts` tidak memanggil `user_track_roblox_uid` maupun `user_try_track_roblox_uid`, dan tidak menyentuh `rbx_account_limit`. Commit `8c516e6f` (2026-08-01) menghapus seluruh blok pre-flight `rbx_account_limit` dari v9 start.
- Lebih penting: `test/loader_security_invariants.test.ts:49-50` **meng-assert ketiadaan** panggilan itu (`assert.doesNotMatch(controller, /user_try_track_roblox_uid/)`). Artinya issue [10] bukan "pasang balik" biasa — invariant test harus di-flip secara sadar dan terdokumentasi, bukan diedit diam-diam.
- Konsekuensi data: `users.roblox_uids` **stale/beku** untuk semua user yang hanya jalan lewat v9 (isinya sisa era v8). `rbx_account_limit` (default 10, bisa diedit seller di dashboard) saat ini **tidak di-enforce di mana pun**. UI dashboard yang menampilkan `total_roblox_accounts` (`v3.projects_users.controller.ts:257`) menampilkan angka stale.
- Kabar baik: RPC atomik `user_try_track_roblox_uid` (migration 098, `FOR UPDATE` row-lock, cap-aware, return `-1` saat over-cap) masih ada dan siap dipakai — tinggal unwired.
- Bug laten yang harus dibereskan [10]: wrapper DAL `users.ts:1152-1167` **fail-open** (RPC error → return `0`, tidak pernah throw).

### 2.2 Tidak ada fungsi remove UID

`roblox_uids` append-only. Tidak ada `user_untrack_roblox_uid`, tidak ada tombstone. Issue [22][23] bangun dari nol.

### 2.3 Reset HWID existing TIDAK men-kick session

`handle_user_reset_hwid_v3` (`controller/v3/projects/v3.user_lookup.controller.ts:489-597`): gate banned → `no_hwid` no-op → `allow_hwid_reset` → cooldown `hwid_reset_cd_h` vs `users.last_reset` → `user_set_fingerprint(id, null)` → audit. **Tidak force-expire session aktif.** Issue [19] menuntut force-expire — berarti primitive bersama harus di-extend dengan parameter eksplisit, bukan bikin rule baru khusus Passport (hindari rule drift).

### 2.4 Kick session: mekanisme sudah lengkap

- `session_force_expire` (project-scoped) + `ws_registry.notify_shutdown` (revoke `ws_token` dulu, lalu WS close 4001 kalau socket hidup) + fallback heartbeat-poll (loader dapat `__status:'expired'` + toast antrian).
- `wait_for_session_terminated(ids, {timeout_ms: 25_000})` — poll 500ms, sengaja < 30s timeout CDN. HTTP selalu 200; caller branch di field `pending`.
- Issue [20] praktis = reuse jalur ini dengan ownership check Passport.

### 2.5 Auth web existing & precedent "buyer surface"

- JWT dashboard **tidak punya `aud`/`iss`** (grep nol hit `setAudience/setIssuer`). Isolasi Passport paling kuat lewat **secret terpisah** (cryptographic fail), bukan claim.
- CSRF bukan double-submit cookie lagi — header HMAC (`X-CSRF-Token`) bound ke JWT `sub`, key di-derive dari `JWT_SECRET` (`core/security/csrf_token.ts`), TTL 15 menit, token disimpan in-memory di client.
- Refresh seller: implicit di middleware (`try_silent_refresh`), **tanpa reuse detection** — Passport [08] menuntut revocation chain, jadi butuh DB-backed token family.
- Precedent yang sudah ada dan mirip Passport: `controller/v3/store/v3.store_oauth.controller.ts` — cookie visitor terpisah (`__aegis_rwd_dc_user`), host-only (tanpa `Domain=.luaegis.net`), rate-limited. **Warning yang jangan ditiru**: `JWT_REWARDS_SECRET` fallback ke `JWT_SECRET` kalau kosong — Passport WAJIB strict, tanpa fallback.
- `v3.auth_by_discord.controller.ts` (dashboard) **tidak punya rate limit sama sekali** — Passport OAuth ikut precedent store/invite (rate-limited), bukan dashboard.
- Surface UI: `app/store/` (top-level, bukan route group, shell sendiri tanpa chrome dashboard) adalah pola yang tepat untuk `app/passport/`.
- Middleware matcher = daftar eksplisit — `/passport/:path*` harus ditambah atau route tidak lewat middleware sama sekali.

### 2.6 Data layer

- `users` row per `(project_id, script_id, user_key)`; `discord_id` nullable; index `idx_users_discord` on `users(discord_id)` (migration 015) → projection lintas project by discord_id sudah index-backed.
- Migration terakhir: `136`. Berikutnya mulai `137`. House style: additive-only, RPC `security definer` + `set search_path = public` + revoke public/anon/authenticated + grant service_role (contoh 093/098/102).
- **Schema drift ditemukan**: tabel `audit_logs` dipakai (`dal/audit_logs.ts`) tapi tidak ada migration file yang membuatnya. Tabel Passport baru harus punya migration proper; drift audit_logs dicatat sebagai tech debt terpisah.
- Primitive existing yang bisa direuse: `nonce_store.consume_nonce` (mem→Redis→PG `auth_nonces`), `check_rate_limit` in-memory (per-proses — cukup untuk single node VPS; relay fleet tidak melayani route Passport), `session_merge_metadata` RPC.

### 2.7 Loader error surface ([11])

Tabel `kick_message` loader (`core/loader/loader.template.lua:73-113`) tidak punya key `account_limit`. TAPI routing `"! <free text>"` → verbatim `access_denied` sudah ada. Jadi v1 **tidak butuh rebuild loader**: kirim `v9_user_kick` dengan pesan English verbatim. Key khusus (`account_limit`, `account_blocked`) masuk loader release train berikutnya (workflow template → build-loader → commit → VPS reload itu mahal dan berisiko, jangan digabung ke rollout Passport).

---

## 3. Arsitektur & keputusan desain

### 3.1 Identity & session (issue [06][07][08])

| Aspek | Keputusan |
|---|---|
| Identity table | `passport_accounts` — keyed `discord_id` unique, scope OAuth `identify` saja |
| Cookie | `__atmc__pass__` (access), `__atmc__pass_ref__` (refresh). httpOnly, Secure prod, SameSite=Lax, **host-only** (tanpa `Domain=.luaegis.net` — blast radius subdomain lebih kecil, ikut precedent store) |
| JWT | HS256 via `jose`, claims `{ sub: passport_id, discord_id, username, avatar, aud: 'passport', epoch, fresh_until? }` |
| Secrets | `JWT_PASSPORT_SECRET` + `JWT_PASSPORT_REFRESH_SECRET`, daftarkan ke `__enforce_strong_secret` di `lib/env.ts`. **Tanpa fallback ke JWT_SECRET** — startup fail kalau kosong di production |
| TTL | access 24h, refresh 14 hari (buyer portal, lebih pendek dari seller 4d/30d) |
| Cross-rejection | Secret berbeda ⇒ token seller gagal secara kriptografis di verifier Passport dan sebaliknya. Ditambah `aud:'passport'` sebagai defense-in-depth + unit test eksplisit dua arah |
| Refresh rotation | **DB-backed family**: tabel `passport_refresh_tokens` (jti, family, passport_id, token_hash sha256, expires_at, used_at, replaced_by). Refresh = endpoint eksplisit `POST /api/v3/passport/auth/refresh` (bukan silent middleware — logic DB jangan di edge). Reuse token yang sudah `used_at` ⇒ revoke seluruh family + bump `passport_accounts.auth_epoch` ⇒ semua access token mati (middleware cek epoch via claim) |
| Fresh reauth (step-up) | Mutation sensitif butuh bukti Discord OAuth roundtrip < 10 menit. Setelah reauth callback sukses → re-mint access token dengan claim `fresh_until = now + 600`. Server cek claim; UI dapat `REAUTH_REQUIRED` → tombol "Verify with Discord" |
| CSRF | Pola header HMAC existing, tapi derive key dari `HMAC(JWT_PASSPORT_SECRET, 'passport-csrf-v1')` (domain-separated dari seller), bound ke `passport_id`, TTL 15 menit, disimpan in-memory di client (pola `csrf_fetch`) |
| OAuth state | `crypto.randomUUID()` nonce di cookie httpOnly 5-menit `__atmc__pass_oauth_state__`, exact match, **cookie dihapus saat dipakai** (one-time), return path allowlist eksplisit (bukan startsWith). Redirect URI dari `env.api_url` (pola dashboard yang sudah diretired dari raw env) |
| Rate limit OAuth | `__rl_api_public` per-IP di start + callback (ikut precedent store_oauth, BUKAN dashboard yang unthrottled) |

Satu Discord boleh jadi seller dan buyer — dua session hidup berdampingan tanpa saling menyentuh. Login Passport tidak mengubah cookie seller apa pun.

### 3.2 Surface & routing

- UI: `app/passport/` top-level (pola `app/store/`), shell sendiri, tanpa sidebar dashboard. Halaman: `/passport` (landing+login), `/passport/access` (overview), `/passport/access/[id]` (detail).
- API: `app/api/v3/passport/*` → `controller/v3/passport/*` (one-liner pass-through, envelope v3 STRICT: `ok_response`/`err_response`, tidak pernah inline `{success:...}`).
- `middleware.ts`:
  - matcher + `/passport/:path*` (dan `/api/v3/passport` sudah tercakup `/api/:path*`? — cek matcher eksplisit, tambah kalau perlu).
  - `__public_paths` + `/api/v3/passport/auth` (OAuth start/callback/refresh/sign-out) dan `/passport` landing.
  - Branch baru: `pathname.startsWith('/passport')` (page, selain landing) → verify `__atmc__pass__` else redirect `/passport?next=...`; `pathname.startsWith('/api/v3/passport/')` (selain `/auth`) → verify JWT Passport, 401 JSON kalau gagal, CSRF Passport untuk method mutating.
  - `__protected_prefixes` seller TIDAK ditambah — dua branch tidak pernah membaca cookie satu sama lain.
  - `__bot_route_patterns` tidak berubah (tidak ada bot route Passport di v1).

### 3.3 Projection akses ([09])

- DAL baru `core/database/dal/passport_access.ts`:
  - `passport_access_list(discord_id)` → users rows lintas project (pakai `idx_users_discord`), join nama project/script via batch lookup.
  - `passport_access_by_id(access_id, discord_id)` → single query `.eq('id', access_id).eq('discord_id', discord_id)` — cross-user otomatis `null` ⇒ **404** (bukan 403; jangan bocorkan eksistensi resource).
- `access_id` publik = `users.id` (uuid). Tidak ada endpoint yang menerima `user_key`.
- DTO **allowlist eksplisit** (bukan omit): `access_id, project_name, script_name, status, key_expire, frozen, created_at, last_seen_at, total_executions`. Field yang HARAM diserialisasi: `user_key, fingerprint, banned_ip_hash, last_login_ip_hash, unban_token, pending_reset_old_hwid, reward_*`. Builder DTO diberi unit test snapshot yang scan field terlarang.

---

## 4. Skema data & migrations (mulai 137)

Semua additive. Sebelum apply: `npm run db:backup` + verifikasi snapshot. RPC ikut house style 093/098/102 (security definer, search_path pinned, revoke public/anon/authenticated, grant service_role).

### `137_passport_identity.sql`
```sql
create table passport_accounts (
  id            uuid primary key default gen_random_uuid(),
  discord_id    text not null unique,
  username      text,
  avatar        text,
  auth_epoch    integer not null default 0,
  disabled      boolean not null default false,
  last_login_at timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create table passport_refresh_tokens (
  jti         uuid primary key,
  family      uuid not null,
  passport_id uuid not null references passport_accounts(id) on delete cascade,
  token_hash  text not null,
  expires_at  bigint not null,
  used_at     bigint,
  replaced_by uuid,
  created_at  timestamptz not null default now()
);
-- index: (passport_id), (family); RLS on, service_role only
-- RPC passport_refresh_rotate(p_jti, p_token_hash, p_new_jti, p_new_hash, p_exp):
--   atomic: kalau used_at sudah terisi -> revoke family (update semua row family) + return 'reused'
--   else mark used, insert pengganti, return 'ok'
```

### `138_passport_audit.sql`
```sql
create table passport_audit_logs (
  id          uuid primary key default gen_random_uuid(),
  request_id  text,
  passport_id uuid,
  discord_id  text,
  action      text not null,          -- 'login'|'reauth'|'reset_hwid'|'close_session'|'remove_roblox'|'sign_out'|'denied'
  access_id   uuid,
  project_id  uuid,
  result      text not null,          -- 'ok' | 'denied:<code>'
  ip_hash     text,
  metadata    jsonb,                  -- allowlist ketat, tanpa secret/fingerprint/IP mentah
  created_at  timestamptz not null default now()
);
-- index (passport_id, created_at desc), (access_id)
```
Catatan: ini sekaligus jadi contoh benar — tabel `audit_logs` lama tidak punya migration file (drift, tech debt terpisah, jangan diperbaiki di rollout ini).

### `139_roblox_uid_tombstone.sql`
```sql
create table user_roblox_uid_blocks (
  user_id       uuid not null references users(id) on delete cascade,
  uid           text not null,
  blocked_until bigint not null,       -- unix s
  reason        text not null default 'passport_remove',
  created_by    uuid,                  -- passport_id
  created_at    timestamptz not null default now(),
  primary key (user_id, uid)
);

-- RPC user_remove_roblox_uid(p_user_id uuid, p_uid text, p_block_s int) returns int:
--   1. select ... from users where id = p_user_id for update      -- lock dulu (urutan lock sama dgn track RPC)
--   2. insert tombstone (upsert blocked_until = now + p_block_s)  -- TOMBSTONE SEBELUM array berubah
--   3. update users set roblox_uids = array_remove(roblox_uids, p_uid)
--   4. return array_length baru
--
-- RPC user_try_track_roblox_uid_v2(p_user_id uuid, p_uid text, p_limit int) returns int:
--   sama dgn v1 (098) + cek tombstone SEBELUM append:
--     blocked_until > now  -> return -2  (uid diblokir)
--     sudah member         -> return count (idempotent)
--     over cap             -> return -1
--   p_limit <= 0 = unlimited (samakan semantik 098)
```
Kedua RPC lock row `users` yang sama lebih dulu ⇒ remove-vs-start terserialisasi, race "UID baru dihapus langsung tercatat ulang" tertutup by construction ([22]).

### `140_users_passport_columns.sql`
```sql
alter table users add column if not exists last_roblox_remove bigint;  -- cooldown remove per whitelist
```

### `project_settings` (JSONB, tanpa migration schema)
- `allow_roblox_account_remove: boolean` — default `false` (project lama otomatis false, sesuai [21]).
- `roblox_remove_cd_h: number` — default `24`.
- Thread lewat 4 titik existing: `models/db/projects.models.ts` (interface + `__default_settings`), create (`v3.projects.controller.ts`), GET + PATCH merge (`v3.projects_detail.controller.ts:234-246`), UI toggle (`app/(dashboard)/project/[uuid]/[section]/page.tsx` — `ToggleRow` existing).

### Idempotency
Reuse `auth_nonces` via `consume_nonce(key, scope, ttl)` dengan scope baru `'passport_mut'` (extend union `nonce_scope` di `nonce_store.ts`). Client kirim header `Idempotency-Key` (uuid) di semua mutation; replay ⇒ `err_response('Duplicate request', 'IDEMPOTENT_REPLAY')` 409. Ditambah semua mutation didesain idempotent secara natural (lihat state machine §5.3).

---

## 5. Kontrak API ([04][13]-[16][19][20][23])

Semua envelope v3. Semua mutation: POST + CSRF + rate limit + `Idempotency-Key` + audit. GET tidak pernah memutasi.

### 5.1 Endpoints

| Method | Path | Fungsi |
|---|---|---|
| GET | `/api/v3/passport/auth/discord` | OAuth start (redirect) |
| GET | `/api/v3/passport/auth/discord/callback` | OAuth callback (login & reauth mode via state) |
| POST | `/api/v3/passport/auth/refresh` | Rotate refresh (reuse ⇒ revoke family) |
| POST | `/api/v3/passport/auth/sign-out` | Clear cookies + revoke family |
| GET | `/api/v3/passport/me` | Profil session (discord_id, username, avatar, fresh_until) |
| GET | `/api/v3/passport/access` | Overview semua whitelist (pagination `?cursor=`, empty state jelas) |
| GET | `/api/v3/passport/access/:access_id` | Detail + **action availability** (server-side, lihat 5.2) |
| GET | `/api/v3/passport/access/:access_id/roblox-accounts` | UID + username/avatar (resolve via `roblox_user_lookup` cached; unknown ⇒ fallback `"Unknown"`), + `blocked_until` kalau tombstoned |
| GET | `/api/v3/passport/access/:access_id/sessions` | Session aktif milik access ini: `session_id, executor, device, region (coarse), place name, created_at`. TANPA ip/hwid/ws_token |
| POST | `/api/v3/passport/access/:access_id/reset-hwid` | Self-service reset |
| POST | `/api/v3/passport/access/:access_id/sessions/:session_id/close` | Close satu session |
| POST | `/api/v3/passport/access/:access_id/roblox-accounts/:uid/remove` | Remove UID + tombstone |

### 5.2 Action availability (dihitung server, [14])

Response detail memuat, per action:
```json
{ "reset_hwid": { "allowed": false, "reason": "COOLDOWN", "cooldown_until": 1785700000 },
  "close_session": { "allowed": true },
  "remove_roblox": { "allowed": false, "reason": "POLICY_DISABLED" } }
```
`cooldown_until` selalu waktu server (unix s) — client hitung countdown dari offset server, **jangan pernah `Date.now()` mentah** (pelajaran bug `LGS_TimeLeft` clock skew).

### 5.3 State machines & idempotency semantik

- **reset-hwid**: `banned → 403 FORBIDDEN` · `no_hwid → 200 {reset:false, no_hwid_yet:true}` (no-op idempotent) · `policy off → 403 POLICY_DISABLED` · `cooldown → 429 COOLDOWN {cooldown_until}` · sukses → fingerprint null, `status='reset'`, force-expire session aktif + WS kick, audit. Reset dua kali beruntun = kedua kalinya jatuh ke `no_hwid` no-op.
- **close-session**: session bukan milik access (join `session.user_id != access_id`) → **404** · sudah mati → 200 `{terminated:true}` (idempotent no-op) · sukses → `notify_shutdown` (WS 4001 + revoke ws_token) → `session_force_expire` → `wait_for_session_terminated([id], 15s)` → `{terminated, pending}`.
- **remove-roblox**: policy off → 403 · uid tidak ada di array → 404 · cooldown (`last_roblox_remove` + `roblox_remove_cd_h`) → 429 · sukses → RPC `user_remove_roblox_uid` (tombstone dulu, `blocked_until = now + roblox_remove_cd_h*3600`) → force-expire semua session aktif yang `metadata.uid == uid` + WS kick → set `last_roblox_remove` → audit. Remove uid yang sama dua kali = 404 kedua kalinya.
- Ketiga mutation: wajib `fresh_until > now` (else 401 `REAUTH_REQUIRED`), CSRF valid, rate limit lolos, `Idempotency-Key` belum terpakai.

### 5.4 Error codes

`UNAUTHORIZED, REAUTH_REQUIRED, FORBIDDEN, POLICY_DISABLED, NOT_FOUND, COOLDOWN, RATE_LIMITED, IDEMPOTENT_REPLAY, VALIDATION`. Cross-user/cross-project SELALU `NOT_FOUND` (anti-enumeration). Pesan English, tanpa detail implementasi.

### 5.5 Rate limit buckets ([12])

| Bucket | Limit awal |
|---|---|
| `passport.oauth:ip` | 10 / menit |
| `passport.read:passport_id` | 60 / menit |
| `passport.mut.<action>:passport_id` | 5 / 5 menit |
| `passport.mut.<action>:access_id` | 5 / 5 menit (target-scoped, cegah dua device satu akun spam) |

In-memory `check_rate_limit` cukup (single node; relay fleet tidak serve route ini). Catat limitasi per-proses di komentar.

---

## 6. Perubahan v9 loader ([10][11]) — bagian paling berisiko

Prinsip: perubahan v9 HANYA blok UID tracking. Tidak menyentuh envelope, nonce, binding, heartbeat, serve.

### 6.1 Wiring

Di `v9.auth_start.controller.ts`, branch whitelisted (bukan FFA), SETELAH `session_start` claim sukses dan HWID commit, SEBELUM response:

```
mode = env V9_UID_TRACKING: 'off' | 'shadow' | 'enforce'   (default 'off')
uid  = session_info.uid (string)

off     -> skip total (perilaku hari ini)
shadow  -> panggil RPC v2; append tetap terjadi (registry mulai benar);
           hasil -1/-2 hanya di-log + metric `passport.uid_shadow_block`
           TIDAK ada kick
enforce -> hasil -1 -> v9_user_kick verbatim:
             "! This key has reached its Roblox account limit (N). Remove an account in Passport or contact the seller."
           hasil -2 -> v9_user_kick verbatim:
             "! This Roblox account was recently removed from this key and is temporarily blocked."
           RPC error -> retry 1x (pola record_execution_metrics);
                        masih error -> fail-CLOSED: kick generic access_denied
                        + audit reason 'uid_track_unavailable' + metric alert
```

- Fail-closed hanya aktif di `enforce`; kill switch darurat = turunkan env ke `shadow`/`off` (tanpa deploy ulang kode, cukup env + reload).
- Wrapper DAL baru `user_try_track_roblox_uid_v2` **throw on error** (jangan tiru wrapper lama yang return 0). Wrapper lama dibiarkan untuk v8.
- FFA session (`user_id null`) dan `hwidless`/project tanpa limit (`rbx_account_limit <= 0`) → skip.

### 6.2 Update invariant test (sadar & terdokumentasi)

`test/loader_security_invariants.test.ts`:
- Hapus dua `doesNotMatch` lama, ganti dengan: `assert.match(controller, /user_try_track_roblox_uid_v2/)` + assert urutan (tracking setelah `session_start`, sebelum response) + assert ada branch fail-closed + assert FFA path tidak memanggil tracking.
- Commit message menjelaskan flip ini merujuk BRY-47.

### 6.3 Kenapa tidak rebuild loader di v1

Routing `"! <text>"` → `access_denied` verbatim sudah ada di template. Pesan English ramah tampil tanpa rebuild. Key kick khusus (`account_limit`, `account_blocked`) dijadwalkan di loader release train terpisah (workflow: template → `npm run build-loader` → commit → push → VPS reload — punya blast radius sendiri, jangan digabung).

---

## 7. Self-service actions — reuse primitive existing ([19][20][21][23])

- **Reset HWID**: extract inti `handle_user_reset_hwid_v3` ke helper bersama `controller/v3/projects/_user_reset_hwid.ts` (pola `_capture.ts`/`_grant.ts` di billing). Signature: `perform_user_reset_hwid(user_row, project, { kick_sessions: boolean, actor })`. Seller/bot path existing pakai `kick_sessions:false` dulu (perilaku tidak berubah), Passport pakai `true`. Alignment seller ke `true` = keputusan terpisah setelah v1 stabil. Satu sumber rule: ban check, `allow_hwid_reset`, `hwid_reset_cd_h` — zero drift.
- **Close session**: reuse `notify_shutdown` + `session_force_expire` + `wait_for_session_terminated`. Timeout Passport 15s (bukan 25s) supaya UX responsif; sisa pending tetap mati via heartbeat 401.
- **Seller policy** ([21]): dua field settings baru (lihat §4). Validasi PATCH: boolean/number clamp (pakai `lib/int4` clamp pattern). Audit perubahan policy via `audit_log` existing event `user.update`-style (atau event baru `project.policy_update`).
- **Remove/replace** ([23]): "replace" TIDAK butuh endpoint — setelah remove, slot kosong; UID baru masuk otomatis lewat v9 start (enforce mode). UI hanya menjelaskan itu.

---

## 8. UI plan ([17][18][24])

- `app/passport/` — shell sendiri (login-style, pola `app/store/_store_shell`), HeroUI + `@solar-icons/react`, copy English-only, tanpa jargon implementasi, tanpa uppercase.
- Halaman:
  - `/passport` — landing + "Continue with Discord". State: signed-out, error OAuth (state mismatch/denied).
  - `/passport/access` — list card per whitelist: project/script name, status chip (active/expired/banned/frozen/reset), expiry. State: loading skeleton, empty ("No access found for this Discord account"), error, partial failure.
  - `/passport/access/[id]` — detail: status, expiry, Roblox accounts (avatar+username+blocked badge), sessions aktif, tiga action + alasan locked (dari action availability server).
- Aturan UX sensitif ([24]):
  - Setiap mutation: modal konfirmasi (remove = typed confirm nama akun), lalu kalau `REAUTH_REQUIRED` → CTA "Verify with Discord" → balik ke state semula setelah reauth.
  - Cooldown countdown dari `cooldown_until` server + offset (`Date.now()` dikoreksi terhadap timestamp response) — bukan clock client mentah.
  - Retry-safe: tombol disabled saat in-flight, `Idempotency-Key` per intent (di-generate saat modal dibuka, bukan saat klik), error `IDEMPOTENT_REPLAY` diperlakukan sukses-idempotent.
  - Tidak ada raw key di DOM/clipboard/console/analytics. Tidak ada data di URL query selain `access_id` uuid.
- Mobile + keyboard nav layak; ikut skill `/frontend-design` + `/heroui-react` saat implementasi.

---

## 9. Threat model & kontrol ([03]) — target 0 vuln

| Ancaman | Kontrol | Bukti test |
|---|---|---|
| IDOR access/session/uid | Semua query `.eq('discord_id', sess.discord_id)` single-query; miss ⇒ 404 | authz test matrix cross-user 404 (semua endpoint) |
| Seller↔Passport privilege bleed | Secret JWT terpisah (crypto fail) + `aud` + middleware branch terpisah + cookie host-only | unit: token seller di route Passport ⇒ 401, dan sebaliknya |
| CSRF | Header HMAC passport-scoped, derive key terpisah, bound `passport_id`, TTL 15m; mutating only | request tanpa/beda header ⇒ 403; token seller CSRF ⇒ 403 |
| OAuth: state replay/CSRF | Nonce cookie one-time (dihapus saat dipakai), exact match, TTL 5m | replay callback ⇒ 401 |
| Open redirect | `next` allowlist eksplisit (Set), bukan prefix match | path luar allowlist ⇒ default `/passport/access` |
| Token theft / refresh reuse | httpOnly+Secure; rotation DB family; reuse ⇒ revoke family + bump `auth_epoch` | reuse test: refresh lama dipakai ulang ⇒ semua token family mati |
| Session fixation | Cookie di-re-mint penuh saat login; tidak pernah menerima session id dari luar | login test |
| Replay mutation | `Idempotency-Key` + `consume_nonce` scope `passport_mut` + desain idempotent | double-submit ⇒ satu mutasi |
| Enumeration | 404 seragam cross-user; error message seragam; rate limit read | probe uuid acak ⇒ 404 identik |
| Race: last UID slot | RPC `FOR UPDATE` cap-aware | 50 parallel start, cap N ⇒ tepat N sukses |
| Race: remove vs start | Kedua RPC lock row users dulu; tombstone ditulis sebelum array berubah | interleave test: start setelah remove ⇒ -2 |
| Race: reset vs heartbeat | Force-expire dulu baru response; heartbeat berikutnya 401 → rebind di run berikut | loader E2E reset-rebind |
| Secret/PII leak | DTO allowlist + audit metadata allowlist + log scan otomatis | redaction test: scan seluruh response & audit rows utk pola key 32-hex, field `fingerprint|ip|user_key|ws_token` |
| Rate-limit bypass | Bucket per passport_id DAN per access_id DAN per IP (oauth) | bypass test multi-akun |
| DoS via mutation spam | Rate limit + cooldown server-side + confirm UX | abuse test |
| Discord outage | OAuth gagal ⇒ error page ramah; session existing tetap jalan (tidak ada dependensi Discord di request biasa) | chaos test |
| DB/Redis outage | Read ⇒ error envelope; mutation ⇒ fail-closed (tidak partial); UID enforce ⇒ §6.1 | chaos test |
| Loader regression | v9 diff HANYA blok UID (flag-gated); invariant test suite; `V9_UID_TRACKING=off` default | full loader E2E hijau di mode off & enforce |

Residual risk (jujur, dicatat di [03]): (a) `roblox_uids` under-counted untuk user lama era v9-only — enforcement awal lebih longgar dari seharusnya, bukan lebih ketat (tidak ada false-block); membaik seiring shadow mode mengisi registry. (b) rate limit in-memory reset saat proses restart. (c) fresh-reauth berbasis claim JWT tidak bisa dicabut sebelum expired (window 10 menit, diterima untuk v1).

---

## 10. Testing matrix ([25]-[29])

| Layer | Isi | Pola existing yang diikuti |
|---|---|---|
| Unit | DTO allowlist snapshot, state machines, CSRF mint/verify, refresh rotation, cooldown math, action availability | `test/*.test.ts` (node:test) |
| Invariant | Flip loader_security_invariants (§6.2) + invariant baru: controller Passport tidak import supabase langsung (DAL only), tidak ada `success` di dalam data envelope | `test/loader_security_invariants.test.ts` |
| API authz | Matrix: {tanpa token, token seller, token passport user A} × {resource user B} ⇒ 401/401/404; CSRF matrix; revoked-family token | contract test |
| Race/DB | 50-parallel last-slot; remove-vs-start; reset-vs-heartbeat; migration rerun idempotent dari snapshot | `scripts/__*_selftest.ts` + production guard (`NODE_ENV==='production'` throw) |
| Loader E2E | off-mode: perilaku identik hari ini (regression). enforce-mode: limit kick, tombstone block, remove→replace rebind, reset→rebind, close via WS & heartbeat fallback | `scripts/__loader_e2e_selftest.ts` |
| Browser E2E | login → overview → detail → ketiga action → sign-out; cooldown/reauth/error states; cross-user URL ⇒ 404 page | Playwright, fixture non-production only |
| Redaction | Scan semua response JSON + baris audit + console output: regex 32-hex key, `fingerprint`, `ip_hash` mentah di response, `ws_token` | script otomatis, jalan di CI |
| Chaos | Discord 5xx, DB down, Redis down, retry storm | selftest |
| Perf | `/access` list & detail < 300ms p95 pada user 50 whitelist; EXPLAIN query utama pakai index | manual + script |

Gate merge per fase: `npx tsc --noEmit` (hapus `tsconfig.tsbuildinfo` dulu), `npm run lint`, suite test hijau, `npm run loader-safe` (fase yang menyentuh loader).

---

## 11. Observability & rollout ([30][31][33])

### Metric/log (privacy-safe)
- Console pattern `[ - PASSPORT - ]`; audit table §4.
- Counters: `passport.login`, `passport.mutation.<action>.<result>`, `passport.denied.<code>`, `v9.uid_track.<mode>.<result>`, `v9.uid_shadow_block` (calon korban enforce — KPI shadow), `v9.uid_track_unavailable` (alert threshold > 0 sustained).
- Alert wajib: uid_track_unavailable spike (indikasi DB sakit + fail-closed aktif = risiko mass-kick), passport.denied spike, refresh-reuse events.

### Feature flags (env, tanpa deploy)
| Flag | Nilai | Fungsi |
|---|---|---|
| `PASSPORT_ENABLED` | 0/1 | 0 ⇒ semua route Passport 404; UI tidak ter-link |
| `PASSPORT_ACTION_RESET` / `_CLOSE` / `_REMOVE` | 0/1 | kill switch per mutation (403 `POLICY_DISABLED`) |
| `V9_UID_TRACKING` | off/shadow/enforce | §6.1 |

### Tahapan
1. **Dormant**: merge semua kode, semua flag off. Loader E2E regression hijau (bukti nol perubahan perilaku).
2. **Internal**: `PASSPORT_ENABLED=1` untuk testing sendiri (akun internal), read-only (mutation flags off).
3. **Read GA**: overview/detail publik, mutations off.
4. **Mutations on**: reset → close → remove, satu-satu, amati audit + metric per action.
5. **UID shadow**: `V9_UID_TRACKING=shadow` ≥ 7 hari. Review `uid_shadow_block`: siapa yang AKAN ke-kick, apakah wajar (bukan false positive massal — pelajaran insiden mass-kick sebelumnya).
6. **UID enforce**: setelah evidence shadow bersih + alert terpasang.
7. **Rollback drill** (wajib sebelum go): matikan tiap flag, buktikan loader auth normal tidak terganggu dan tidak ada data hilang (tombstone & registry tetap; hanya enforcement yang berhenti).
8. **Go/no-go** ([33]): checklist §12 lengkap, nol P0/P1 security finding, evidence tercatat di Linear.

---

## 12. Urutan eksekusi (PR plan, map ke Linear)

Setiap PR: update issue Linear terkait (In Progress → Done + summary evidence), commit message casual Indonesian, tidak auto-commit tanpa perintah.

| PR | Isi | Issues | Depends |
|---|---|---|---|
| PR0 | Docs: scope lock, kontrak v9 (diagram sesuai implementasi §2), threat model final, kontrak API final, migration plan | [01][02][03][04][05] | — |
| PR1 | Migrations 137-140 + models + DAL (`passport_access`, `passport_accounts`, refresh tokens, audit, tombstone RPC, track v2) + unit test DAL | [06] | PR0 |
| PR2 | Auth: OAuth start/callback/reauth, cookies, JWT, refresh rotation, CSRF, middleware branch, sign-out + test authz dua arah | [07][08] | PR1 |
| PR3 | Primitives: rate-limit buckets, idempotency scope, audit writer + read APIs: overview/detail/roblox-accounts/sessions + projection | [09][12][13][14][15][16] | PR2 |
| PR4 | v9 UID: RPC v2 wiring flag-gated + fail-closed + flip invariant test + loader error verbatim + loader E2E off/enforce | [10][11] | PR1 |
| PR5 | Actions: shared reset helper + reset/close/remove endpoints + seller policy settings + kick wiring | [19][20][21][22][23] | PR3, PR4 |
| PR6 | UI: shell, overview, detail, action UX (konfirmasi/cooldown/reauth/recovery) | [17][18][24] | PR3 (read) / PR5 (actions) |
| PR7 | Test suites: authz matrix, race selftests, loader E2E lengkap, browser E2E, redaction scan, chaos, perf | [25][26][27][28][29] | PR5, PR6 |
| PR8 | Rollout: flags, metrics, alerts, docs buyer/seller/support/privacy/runbook, rollback drill, go/no-go | [30][31][32][33] | PR7 |

Estimasi kasar: PR1-PR4 = inti backend (~60% effort), PR5-PR6 = actions+UI, PR7-PR8 = verifikasi+rollout. Jangan mem-paralel PR4 dengan PR5 di file yang sama (`v9.auth_start.controller.ts` hanya disentuh PR4).

---

## 13. Keputusan yang butuh konfirmasi owner (sebelum PR2)

1. **Discord app**: dedicated OAuth app untuk Passport (scope `identify` saja, isolasi penuh — rekomendasi) vs reuse client existing dengan redirect URI baru. Dedicated butuh setup di Discord Developer Portal + 2 env baru.
2. **Fresh-reauth window**: 10 menit (rekomendasi) — atau lebih ketat/longgar?
3. **Tombstone duration**: sama dengan `roblox_remove_cd_h` (default 24h, rekomendasi) — atau fixed terpisah?
4. **Fail-closed saat infra error di enforce mode**: rekomendasi retry-1x-lalu-kick sesuai tuntutan issue [10], dengan kill-switch env + alert. Alternatif lunak (fail-open + alert) menyalahi acceptance criteria Linear — kalau mau dilunakkan, issue [10] harus diedit dulu.
5. **Seller reset-HWID ikut men-kick session juga?** v1: hanya Passport yang kick (perilaku seller tidak berubah). Alignment menyusul.
6. **Domain**: `/passport` di main domain (rekomendasi, tanpa friction DNS/CF) vs subdomain `passport.luaegis.net`.

---

## 14. Checklist compliance repo (gate setiap PR)

- [ ] Envelope v3 di semua response; tidak ada `success` di dalam `data`.
- [ ] Controller tidak memanggil Supabase langsung — semua lewat DAL.
- [ ] Path alias, snake_case, dot-suffix filenames, `__` module constants, komentar `// - ... - \\` singkat.
- [ ] Copy user-facing English; commit message Indonesian gaul.
- [ ] `npm run db:backup` sebelum apply migration; RPC additive + service_role only; tanpa destructive op.
- [ ] `npx tsc --noEmit` per package (hapus tsbuildinfo dulu), `npm run loader-safe` untuk PR yang menyentuh loader.
- [ ] Tidak ada perubahan `__bot_route_patterns` (tidak ada bot endpoint baru di v1).
- [ ] Linear: status + summary + evidence sinkron sebelum lapor selesai.
- [ ] `/simplify`, `/security-review`, `/code-review` di setiap PR kode; `/humanizer` untuk docs/copy.
