# Redesign Discord-Server Gate — Desain

- **Tanggal:** 2026-06-03
- **Status:** Disetujui (desain) — siap lanjut ke implementation plan
- **Area:** `lua-aegis/` (dashboard modal + landing ad-reward + REST API v3)
- **Skill motion:** `transitions-dev`
- **Catatan:** fitur backend-nya SUDAH jadi & enforced. Ini pass redesign UX (dashboard + visitor) + sedikit data pendukung + layer motion. **Tidak menyentuh loader** (`loader.template.lua`), jadi tidak ada `build-loader`.

---

## 1. Ringkasan

Discord-server gate (visitor wajib join server Discord owner sebelum bisa claim reward) saat ini berfungsi penuh dan diverifikasi server-side. Tapi UX-nya kurang:

- **Dashboard:** konfigurasinya ketumpuk 2 level (toggle `Require Discord OAuth` → toggle `Discord server required` → grid field yang ke-indent `pl-[43px]`). Sempit, hubungan antar-toggle implisit, dan kalau belum ada server yang connect owner kena error lalu harus keluar modal (dead-end).
- **Visitor:** cuma banner pasif "Discord server required" + tombol Join, lalu kalau klik Start sebelum membership ke-detect dapat error kasar *"Join the Discord server, then press Start again."* Tanpa feedback, tanpa deteksi otomatis.

Redesign ini mengubah **4 hal**: struktur config dashboard, flow join visitor, sedikit data pendukung, dan layer motion. Yang **tidak** berubah: enforcement `check_guild_member` di `/start` + `/finish`, dan keempat kolom data yang sudah ada.

## 2. Keputusan desain (hasil sesi visual companion)

| # | Keputusan | Pilihan |
|---|---|---|
| Scope | Surface yang diredesign | Dashboard config + visitor landing + concept/IA + motion (semuanya) |
| Struktur dashboard | Cara config disusun | **Gate + scope** — satu master switch + pilihan 2-baris (`Just sign in` / `Sign in + join my server`), sign-in-only tetap ada |
| Flow visitor | Cara verifikasi membership | **Explicit verify + auto-check saat balik ke tab** + endpoint membership ringan |
| Motion | Feel animasi | **Lively & springy** (spring easing + sedikit pop), transform/opacity saja |

---

## 3. Desain detail

### 3.A Dashboard config — "Gate + scope"

Lokasi: [edit_reward_modal.tsx](../../../lua-aegis/app/(dashboard)/rewards/elements/edit_reward_modal.tsx), tab **Access**. Blok lama (OAuth toggle → server toggle → grid) diganti satu card.

**Struktur (resting → on):**

1. **Header row + master Switch** — label `Require Discord to claim`, subcopy `Visitors sign in with Discord before they can claim`. OFF = card tenang, body kosong.
2. **ON → reveal "scope"** — dua radio-row flat (bukan segmented bar):
   - `Just sign in` — subcopy `OAuth only`
   - `Sign in + join my server`
3. **Scope = "Sign in + join my server" → reveal "server block":**
   - **Identity row** server terpilih: **guild icon + nama** (mis. `A7OMIC`) + chip `✓ Verified at claim` + tombol ghost `Change`.
   - **Invite link** input dengan adornment **✓/✗ live**.
   - **Effect line** (inset, plain English, rewrite live): `Claimers must be in A7OMIC — we verify membership when they claim.`

**Mapping ke kolom DB (tidak nambah flag baru):**

| UI state | `require_dc_oauth2` | `require_discord_server` |
|---|---|---|
| Master OFF | `false` | `false` |
| ON + `Just sign in` | `true` | `false` |
| ON + `Sign in + join my server` | `true` | `true` |

Ini bikin "membership butuh sign-in" jadi satu pilihan yang kelihatan, bukan dependency tersembunyi yang dulu harus dipaksa lewat `require_dc_oauth2: v ? p.require_discord_server : false`.

**Smart default & states (semua inline, no dead-end):**

- **1 server connected** → auto-select, identity row langsung terisi.
- **Banyak server** → guild teratas pre-selected (tidak pernah kosong); `Change` buka sisanya.
- **Manual-ID fallback** → lewat `Change → Enter server ID`, identity row tukar jadi input ID dengan validasi snowflake (17–20 digit) live `✓/✗`.
- **No servers connected** → identity row jadi action-row inline: `No server connected yet` + tombol `Connect` (buka `/integrations/discord` di **tab baru**, modal + edit tetap hidup) + link `enter a server ID manually`. **Bukan** bounce keluar.
- **Loading** → skeleton row, switch tetap interaktif.
- **Error / regrant_required** → strip amber inline + tombol `Try again`, fallback manual-ID tetap ada.

**Guard save:** kalau scope = server tapi (server belum dipilih ATAU invite invalid) → field bersangkutan di-outline + focus, bukan toast generik. Validasi invite: pola `discord.gg/<code>` atau `discord.com/invite/<code>`, hint amber saat ngetik, merah hanya setelah blur (error-prevention).

> Folding toggle `Require Discord OAuth` lama ke dalam master-switch+scope sudah **disetujui user**. Cara set OAuth-only berubah, tapi kapabilitasnya tetap ada.

### 3.B Visitor flow — explicit verify + auto-check on focus

Lokasi: [landing.client.tsx](../../../lua-aegis/app/ad-reward/[slug]/landing.client.tsx).

1. **Sign-in screen** (`needs_discord`) — kasih sequencing 2-langkah yang jelas: `1 · sign in → 2 · join A7OMIC`. Copy & guild name/icon pakai data asli.
2. **Gate step** (`needs_server`, sudah signed-in, belum member) — banner pasif diganti step fokus:
   - Guild icon + `Join A7OMIC to continue` + subcopy `You must be a member of this server to claim.`
   - CTA `Join Server` (buka invite di tab baru).
   - **Auto-check:** saat visitor balik ke tab kita (`window` focus), fire **satu** membership check. Biasanya sudah verified sebelum mereka klik apa-apa.
   - **Manual fallback:** tombol `I've joined — verify`.
   - **States:** `Checking membership… (spinner)` → `You're in ✓` (auto-advance ke claim) / `Don't see you yet — make sure you joined A7OMIC, then check again`.
   - **Discord down:** `Membership couldn't be verified. Try again.` (graceful, bukan dead-end).

**Aturan auto-check (anti-spam Discord API):** hanya fire kalau `needs_server && signed_in && belum-verified`; debounce (skip kalau ada check < ~5s lalu); berhenti setelah sukses. Maksimal 1 check per balik-tab + 1 per klik manual.

### 3.C Backend & data pendukung

**(i) Endpoint membership ringan — BARU.**

- Route: `POST /api/v3/r/<slug>/membership` (mengikuti pola public reward-call: pakai `session_token` dari bootstrap + wire-encryption seperti `/s`, supaya bukan probe terbuka).
- Logika: baca identitas Discord visitor dari cookie (`read_visitor_discord`), resolve `discord_server_id` dari reward via slug (server-side, tidak dibocorkan), jalankan `check_guild_member` yang **sudah di-cache** (`200→2m`, `404→30s`).
- Response (envelope strict): `ok_response({ member: boolean })`; kalau Discord unavailable → `err_response('...', 'DISCORD_SERVER_UNAVAILABLE')`.
- Controller baru: `controller/v3/rewards/v3.rewards_membership.controller.ts`; route wrapper one-liner di `app/api/v3/r/[slug]/membership/route.ts`. Reuse `core/integrations/discord_guild.ts`.
- **Enforcement asli tidak berubah:** ini cuma buat UX verify. `/start` + `/finish` tetap re-check membership, jadi keamanan claim identik.

**(ii) Resolve identitas guild saat bootstrap — TANPA migration.** *(direvisi saat implementasi)*

- Pakai `fetch_guild_info(discord_server_id)` yang **sudah ada** di `core/integrations/discord_guild.ts` — return `{ name, icon }`, di-cache 5 menit per guild. Walau traffic tinggi, Discord cuma ke-hit max sekali per guild per window. Di-resolve paralel di dalam `Promise.all` bootstrap (bukan await terpisah).
- URL icon dibangun lewat helper baru `discord_guild_icon_url(id, hash)` di `lib/discord_avatar.ts` — single source of truth; bots-list + guild-resolve controller + bootstrap semua pakai ini (dedup 3 call site).
- **Tidak jadi pakai migration / kolom baru.** Lebih simpel, selalu fresh (owner rename guild / ganti icon langsung ke-reflect ≤5 menit), nol risiko DB. Dashboard sudah dapat nama/icon dari endpoint bots.

**(iii) Enrich bootstrap.**

- `reward_bootstrap_secret` ditambah `discord_server_name: string | null` + `discord_server_icon_url: string | null` (di dalam blob AES-GCM yang sudah ada). Landing baca dari sini.

### 3.D Motion (transitions-dev, lively)

Spring easing + sedikit scale pop. **Transform/opacity saja, tanpa `filter:blur`** (mematuhi aturan FPS ad-reward — lihat memory `project_ad_reward_fps`).

| Interaksi | Recipe transitions-dev |
|---|---|
| Gate body / scope / server block expand | `panel reveal` |
| Effect line + label tombol (`Join` → `Verifying` → `You're in`) | `text swap` |
| Adornment invite `✓/✗` | `icon swap` |
| Sukses `Verified` (dashboard chip + landing) | `success check` (pop) |
| Invite invalid saat blur / `Don't see you yet` | `error shake` |

Menggantikan tween `motion/react` (`__discord_expand_transition`) yang ada di modal sekarang.

---

## 4. Apa yang TIDAK berubah (preserved)

- Enforcement membership server-side di `/start` + `/finish` (`check_guild_member`).
- Empat kolom existing: `require_dc_oauth2`, `require_discord_server`, `discord_server_id`, `discord_server_invite`.
- Validasi connected-guild ke `bot_guild_configs` + error `DISCORD_SERVER_NOT_CONNECTED`.
- Envelope API strict (`ok_response`/`err_response`).
- **Tidak ada** perubahan loader → tidak ada `build-loader`/rebuild.

## 5. File yang disentuh (perkiraan)

- `app/(dashboard)/rewards/elements/edit_reward_modal.tsx` — blok config Gate+scope + lively motion + states.
- `app/ad-reward/[slug]/landing.client.tsx` — sign-in sequencing + gate step + verify/on-focus (+ `checked_once` biar member lama nggak flash gate).
- `controller/v3/rewards/v3.rewards_public.controller.ts` — enrich bootstrap (paralel `fetch_guild_info`) + `handle_membership`.
- `app/api/v3/r/[slug]/m/route.ts` — **baru** (POST → handle_membership).
- `core/integrations/rewards/wire_crypto.ts` + `lib/reward_wire.ts` — tag `TAG_M` (server + client).
- `lib/discord_avatar.ts` — helper baru `discord_guild_icon_url` (+ dedup 2 call site lama di `v3.discord_bots` & `v3.discord_guild`).
- `models/idx/rewards.models.ts` — `reward_bootstrap_secret` (+ name/icon) + `reward_membership_response`.
- **TANPA migration / kolom DB** — identitas guild di-resolve on-demand (cached), bukan disimpan.

## 6. Keamanan & rate-limit

- Endpoint membership: gate pakai `session_token` bootstrap; jangan bocorkan `discord_server_id`/`discord_user_id`; balikin `{member}` saja.
- Auto-check dibatasi (1 per focus + debounce) supaya tidak menghajar Discord API; `check_guild_member` sudah punya cache + (di level Discord profile) ban-shield Cloudflare. Pertimbangkan rate-limit per-session ringan di endpoint baru.
- Nama/icon guild di-resolve server-side (`fetch_guild_info` + bot token), bukan dari client (anti tamper).
- **Tidak ada perubahan DB schema** (identitas guild di-cache, bukan disimpan) → tidak perlu backup/migration.
- Invite link + server-ID divalidasi server-side di CRUD (regex `https` Discord-invite + snowflake `^\d{17,20}$`) → tidak ada stored-XSS dari `href` "Join Server" yang dilihat visitor.

## 7. Out of scope / YAGNI

- Auto-poll membership berkala (ditolak — lebih berat ke Discord API).
- Gate berbasis role / account-age / multi-server (composer "sentence" ditolak; gate tetap 1 server).
- Dedicated Discord tab / slide-over sheet (ditolak).
- Perubahan loader / format obfuscation.

## 8. Pertanyaan terbuka

Tidak ada blocker. (a) Folding toggle `Require Discord OAuth` ke master-switch + scope — disetujui. (b) Rencana migration/kolom guild **dibatalkan** saat implementasi — diganti `fetch_guild_info` cached (lebih simpel, selalu fresh, nol risiko DB). Tidak ada perubahan schema.

---

## 9. Revisi v2 (2026-06-03) — toggles + "Must wear Server Tag"

Setelah review UI, struktur radio diganti **toggles**, plus fitur baru **Server Tag**. Brainstorm visual → pilih **Opsi 1 (dua sibling toggle + shared server)**.

### 9.A Struktur dashboard (ganti radio)
- Master `Require Discord to claim` (= `require_dc_oauth2`).
- Saat ON → reveal **dua sibling toggle** (config-driven map `__gate_requirements`):
  - `Must join your server` → `require_discord_server`
  - `Must wear your server tag` → `require_server_tag` (BARU). Copy: "Stronger — wearing a tag means they've joined."
- **Shared server block** muncul kalau salah satu toggle ON (`require_discord_server || require_server_tag`); identitas guild + invite + validasi dipakai bareng.
- Effect line + tag-note adaptif sesuai requirement aktif.
- **Empty-state "Discord connection needed"** didesain ulang jadi notice card: icon-chip (LinkRound) + judul bold + sub + pill CTA `Connect` (accent biru + `liquid-glass-border`), manual Server-ID input di bawah. No dead-end.

### 9.B Server Tag — konsep & verifikasi
- "Server Tag" = fitur Discord `primary_guild` (`identity_guild_id`, `identity_enabled`, `tag`, `badge`). Memakai tag server X **mengimplikasikan** member X (tag lebih kuat dari membership).
- Helper baru `check_server_tag(guild_id, user_id)` di `core/integrations/discord_guild.ts` — GET `/users/{id}` pakai bot token, cek `primary_guild.identity_guild_id === guild_id && identity_enabled === true`. Cached (200→2m, lain→30s), mirror `check_guild_member`.
- Tag reuse `discord_server_id` yang sama — **tidak ada server kedua**.

### 9.C Backend (require_server_tag)
- **Migration 096** `096_reward_server_tag.sql` — `ADD COLUMN require_server_tag boolean not null default false` (additive). Tidak ada runner → apply manual + backup dulu.
- `reward_row` (db) + `reward_settings` (idx) + `_shape.shape_reward_settings` + CRUD (zod/default/validate/patch) + bootstrap (`require_dc_oauth2` derive include tag, kirim `require_server_tag`).
- Enforcement: `/start` + `/finish` cek tag setelah membership → error code **`DISCORD_TAG_REQUIRED`** (403). Server-side, unskippable.
- `/m` di-extend: cek join + tag **paralel** (Promise.all), balikin `{ satisfied, member, tag_ok }` (ganti `{ member }`). `reward_membership_response` diupdate.

### 9.D Landing (tag-aware)
- bootstrap_secret/bootstrap_data + `require_server_tag`. `needs_discord` include tag.
- Derived: `needs_join` / `needs_tag` / `needs_gate`; gate step `gate_title`/`gate_sub` adaptif (join / tag / both).
- `check_membership` baca `inner.data.satisfied`; hint `need_join` (belum member — prasyarat) vs `need_tag` (member tapi belum pakai tag). `on_start` handle `DISCORD_TAG_REQUIRED`.

### 9.E Review v2
3 agent (correctness / security / simplify). Fixed: master-toggle nggak clear `require_server_tag` (UI desync) + `check_membership` deps kurang `require_server_tag`. Simplify: dua toggle → config map. Security: **clean** (tag fetch pakai signed-cookie user_id + validated snowflake guild_id; no injection/SSRF/XSS; migration additive). Duplikasi check di /start//finish//m **disengaja** (security-critical).

### 9.F Deploy
Migration 096 apply manual (backup dulu). Sisanya `git pull` + `pm2 reload`. Tetap **tanpa loader rebuild**.
