# Plan: Login & Daftar pakai Email + Password + License Key

Tanggal: 2026-06-28
Status: PLANNING (belum dikerjain, belum dicommit)

> Ditulis pakai bahasa paling simpel. Tiap bagian ada **plus/minus** dan **bahaya (vuln) + cara nutupnya**.

---

## 1. Mau bikin apa? (versi anak kecil)

Sekarang kalau orang mau punya akun di dashboard, **wajib lewat Discord** dulu, baru masukin invite code.

Mau diubah jadi: orang bisa **daftar pakai Email + Password + License Key**. Discord jadi **opsional** (boleh ditempel belakangan, boleh nggak).

Analogi gampang:
- **Email** = nama panggilan kamu (biar dikenalin).
- **Password** = kunci rumah kamu.
- **License Key** = tiket masuk yang ngasih kamu paket (free/pro/dll). Ini **sama** dengan "invite code" yang udah ada — cuma ganti nama jadi "License Key".

Jadi intinya: **nambahin** cara baru, bukan ngebongkar yang lama. Login key (32-hex) dan Discord tetap bisa dipakai.

---

## 2. Sekarang vs Nanti

| | Sekarang | Nanti |
|---|---|---|
| Daftar | Discord (wajib) + invite code | **Email + Password + License Key** (Discord opsional) |
| Login | Login key (32-hex) atau Discord | **Email + Password** (utama), login key & Discord tetap ada |
| Email | Diambil dari Discord, kadang kosong | **Wajib & wajib diverifikasi** |
| Discord | Wajib | **Opsional** (boleh ditempel) |
| Lupa password | Nggak ada | **Ada** (link reset via email) |

---

## 3. Bagian yang berubah (biar jelas mau ngoprek apa)

### 3a. Database (migration `108_accounts_email_password_auth.sql`)
Tambah kolom di tabel `accounts`:
- `password_hash text NULL` — kunci yang udah "digembok" (nggak bisa dibalik jadi password asli).
- `email_verified boolean NOT NULL DEFAULT false` — udah klik link verifikasi belum.
- `cred_epoch int NOT NULL DEFAULT 0` — "nomor seri kredensial". Naik tiap ganti/reset password, biar sesi lama mati.
- `discord_id` → **boleh kosong** (DROP NOT NULL).
- Index unik: `lower(email)` **cuma kalau email nggak kosong** — biar email nggak bisa dobel.

Tabel baru `auth_email_tokens` (buat tiket verifikasi & reset):
- `token_hash` (sha256 dari tiket — kita simpen FOTONYA, bukan tiket aslinya),
- `account_id`, `purpose` (`verify` / `reset`), `expires_at`, `used_at`.

### 3b. File kode baru
- `core/crypto/password.ts` — bikin & cek gembok password (pakai `node:crypto` scrypt, **nggak nambah library**).
- `core/integrations/email/resend.ts` — kirim email lewat Resend (cuma `fetch` + 1 API key).
- `core/database/dal/auth_tokens.ts` — atur tabel tiket (bikin, cek, tandai kepake).
- Controller baru di `controller/v3/auth/`: verify-email, resend-verification, forgot-password, reset-password, set-credentials.

### 3c. Endpoint (semua di bawah `/api/v3/auth`, udah "public" di middleware)
| Endpoint | Buat apa |
|---|---|
| `POST /sign-up` (diubah) | Daftar: `{ email, password, username, invite_code }` |
| `POST /sign-in` (diubah) | Login: terima `{ email, password }` **atau** `{ api_key }` |
| `GET /verify-email?token=` (baru) | Klik link verifikasi |
| `POST /resend-verification` (baru) | Kirim ulang email verifikasi |
| `POST /forgot-password` (baru) | Minta link reset |
| `POST /reset-password` (baru) | Set password baru pakai tiket |
| `POST /api/v3/me/set-credentials` (baru, butuh login) | Set/ganti password + email, dan untuk akun lama |

### 3d. UI
- `app/(auth)/login/page.tsx` — tambah field Email + Password di tab Sign in & Sign up. Tombol Discord turun jadi opsional.
- Baru: `/onboarding/secure` (akun lama dipaksa set password), layar "cek email kamu", halaman `/reset-password`.
- `settings/profile` — tempat ganti password & tempel/lepas Discord.

---

## 4. Alur lengkap (step-by-step, bahasa bayi)

### Daftar (orang baru)
1. Isi email, password, license key (username opsional).
2. Server cek: email bener, password kuat, license key valid & belum kepake.
3. Server "kunci" license key-nya (biar nggak dipakai 2x), bikin akun, password digembok.
4. Akun statusnya **belum verified** → **belum dikasih masuk**.
5. Server kirim email "klik ini buat verifikasi". Layar bilang "cek email kamu".
6. Orang klik link → akun jadi **verified** → baru boleh login.

### Login
1. Isi email + password.
2. Server cek gemboknya cocok nggak.
3. Kalau **belum verified** → ditolak, ada tombol "kirim ulang email".
4. Kalau cocok & verified → dikasih sesi (cookie) → masuk dashboard.

### Lupa password
1. Isi email di "forgot password".
2. Server **selalu** jawab "kalau emailnya ada, link udah dikirim" (biar orang iseng nggak tau email mana yang kedaftar).
3. Kalau email beneran ada → kirim tiket reset (berlaku 1 jam, sekali pakai).
4. Orang klik link → isi password baru → password diganti, `cred_epoch` naik (sesi lama mati), kirim email "password kamu barusan diganti".

### Akun lama (yang udah ada sekarang) — pakai SOFTENER read-only
1. Login kayak biasa (Discord / login key).
2. Server kasih sesi, tapi tandain `pwd_set: false`.
3. Middleware liat `pwd_set:false` → **boleh masuk lihat-lihat (read-only)**, tapi semua aksi ngubah data (POST/PUT/PATCH/DELETE) **diblok** + muncul banner "set password kamu". Ini niru pola **read-only gate** yang udah ada (yang dipakai pas paket expired).
4. Ada halaman `/onboarding/secure` buat set email + password → verifikasi email → `pwd_set:true` → akses penuh.
5. Jadi pelanggan existing **nggak kekunci total** — masih bisa lihat dashboard, cuma nggak bisa ngubah sampe beres.

---

## 5. ⚠️ DAFTAR BAHAYA (VULN) + CARA NUTUP + PLUS/MINUS

Ini bagian paling penting. Tiap bahaya: **apa**, **kenapa serem**, **cara nutup**.

### A. Soal Password

**A1. Password disimpen mentah / di-hash lemah**
- Serem: kalau DB bocor, semua password kebaca → akun di web lain (yang passwordnya sama) ikut kebobol.
- Nutup: gembok pakai **scrypt** (lambat & ada garam/salt unik tiap orang). Bandingin pakai `timingSafeEqual`. JANGAN MD5/SHA1 polosan.

**A2. Password ketebak (brute force / coba-coba)**
- Serem: bot nyoba ribuan password sampe tembus.
- Nutup: **rate limit** per-IP **dan** per-akun (pola `rl_key_credential` udah ada). Banyak gagal → kunci sementara. Password wajib ≥ 8 huruf + nggak boleh password pasaran (cek daftar password jelek).

**A3. Password kepanjangan bikin server lemes (DoS)**
- Serem: orang kirim password 5 juta huruf → scrypt mikir berat → server sibuk.
- Nutup: **batasi panjang password** (misal maks 128 huruf) SEBELUM digembok.

**A4. Bocoran lewat waktu respon (timing attack) buat nebak email kedaftar**
- Serem: kalau email nggak ada, server jawab cepet; kalau ada, lambat (karena ngecek gembok). Dari beda waktu, orang tau email mana yang kedaftar.
- Nutup: kalau email nggak ketemu, **tetap pura-pura ngecek gembok** (hash boongan) biar waktunya sama.

Plus/minus scrypt:
- ➕ Nggak nambah library, udah bawaan Node, aman dan teruji.
- ➖ Sedikit lebih "jadul" dari argon2id (standar terbaru). Tapi buat kasus ini cukup banget.

### B. Soal Email & Tebak-tebakan (Enumeration)

**B1. Orang iseng nebak email mana yang kedaftar**
- Serem: dari pesan beda ("email nggak ada" vs "password salah"), orang bisa ngumpulin daftar email pelanggan kamu.
- Nutup: pesan login **seragam**: "Invalid credentials" (nggak peduli email salah atau password salah). Forgot-password **selalu** jawab sama. Daftar email kembar dijawab netral.

**B2. Squatting — orang booking email korban duluan**
- Serem: penyerang daftar pakai email korban (tapi nggak verifikasi) → pas korban mau daftar, "email udah dipakai" → korban kekunci.
- Nutup: akun yang **belum verified** boleh "diambil alih" sama pendaftaran baru (yang nantinya verified). Jadi akun belum-verified nggak bisa ngunci email orang.

**B3. Ganti email serampangan**
- Serem: akun kebobol → penyerang ganti email → korban kehilangan akun selamanya.
- Nutup: ganti email **wajib verifikasi email baru** dulu (login identity belum pindah sampe verified), DAN **kirim notif ke email lama** ("email kamu lagi diganti") biar korban sadar.

### C. Soal Tiket (Token Verifikasi & Reset)

**C1. Tiket ketebak**
- Serem: tiket gampang ditebak → orang verifikasi/reset akun orang lain.
- Nutup: tiket = **acak 32 byte** (nggak mungkin ditebak).

**C2. Tiket bocor dari DB**
- Serem: DB bocor → semua tiket kepegang → bisa reset akun siapa aja.
- Nutup: simpen **sha256-nya doang** (fotonya), bukan tiket aslinya. Yang aslinya cuma ada di email user.

**C3. Tiket bocor dari URL (kecatat di log/history/referrer)**
- Serem: link reset ada di URL → bisa nyangkut di log server, history browser, atau "referrer" ke situs lain.
- Nutup: tiket **sekali pakai** + **cepet kadaluarsa** (verify 24 jam, reset 1 jam) + set `Referrer-Policy: no-referrer` di halaman itu.

**C4. Tiket dipakai 2x / balapan (race)**
- Serem: 1 tiket dipakai berkali-kali.
- Nutup: pas dipakai, **tandai `used_at` secara atomik** (sekali pakai langsung mati).

**C5. Link verifikasi/reset nunjuk ke domain palsu (Host header poisoning)**
- Serem: penyerang nipu server biar bikin link ke domain dia → korban klik → tiketnya nyampe ke penyerang → akun diambil. (Codebase udah pernah kena warning ini di OAuth Discord.)
- Nutup: link **selalu** dibangun dari `env.app_url` (alamat resmi yang dipatok), **JANGAN** dari header `Host` request.

Plus/minus pakai **tabel tiket** (bukan JWT stateless):
- ➕ Bisa "sekali pakai" beneran, bisa dicabut, ada jejak audit.
- ➖ Nambah 1 tabel + perlu bersih-bersih tiket kadaluarsa (cron).
- (JWT stateless lebih ringan tapi susah dibikin "sekali pakai" — makanya buat reset kita pilih tabel.)

### D. Soal Sesi (Cookie / Login)

**D1. Reset password tapi sesi lama masih hidup**
- Serem: akun kebobol, korban reset password, tapi penyerang yang udah login **tetap** bisa jalan (sampe 4 hari, umur cookie).
- Nutup: pas reset/ganti password, **`cred_epoch++`**. Dicek di titik yang emang udah nyentuh DB (`/auth/me` + refresh) → sesi lama ketendang. (Trade-off: nggak dicek tiap request biar nggak berat; jeda matinya = interval refresh, bukan instan. Bisa diperketat nanti.)

**D2. Session fixation**
- Serem: penyerang "nanem" sesi sebelum korban login.
- Nutup: **selalu mint cookie baru** pas login & pas set password (udah gitu polanya).

**D3. CSRF di endpoint yang ngubah data**
- Serem: situs jahat maksa browser korban kirim request "ganti password" diam-diam.
- Nutup: endpoint yang butuh login (`set-credentials`) tetap lewat **CSRF gate** yang udah ada. Endpoint publik (login/signup/forgot/reset) di-protek pakai rate-limit + cookie SameSite + cek Origin.

### E. Soal Migration Akun Lama & Discord Opsional

**E1. Gate "paksa set password" bisa dilewatin**
- Serem: user `pwd_set:false` manggil API ngubah-data langsung (bukan lewat halaman) buat ngakalin softener read-only.
- Nutup: gate-nya di **middleware** dan nutup **route API yang ngubah data juga** (POST/PUT/PATCH/DELETE), bukan cuma navigasi halaman. Sama persis kayak read-only gate paket-expired.

**E2. `discord_id` boleh kosong → kode lama yang ngira selalu keisi jadi error/bahaya**
- Serem: ada kode `account_by_discord(null)` yang bisa nyamain banyak baris kosong → ketuker identitas.
- Nutup: **audit semua pemakai `discord_id`**, larang lookup pakai null. Flow end-user (`/whitelist`, loader) AMAN — itu pakai tabel `users`, bukan `accounts`.

**E3. Lepas Discord pas itu satu-satunya cara masuk**
- Serem: user lepas Discord padahal belum set password → kekunci selamanya.
- Nutup: **larang lepas Discord** kalau belum ada password.

**E4. Email kembar / kosong di akun lama bikin index unik gagal dibikin**
- Serem: ada 2 akun lama email-nya sama → bikin unique index error / migration gagal.
- Nutup: **cek & bersihin dulu** sebelum bikin index (partial index `WHERE email IS NOT NULL` udah aman buat yang kosong).

### F. Soal Email Infra (Resend)

**F1. Email bombing**
- Serem: penyerang mencet "kirim ulang"/"forgot" berkali-kali → korban kebanjiran email, kuota Resend abis, domain kena blokir.
- Nutup: **rate-limit per-email & per-IP** + jeda (cooldown) antar kirim.

**F2. API key Resend bocor**
- Nutup: simpen sebagai **secret** (`req_secret`), nggak pernah di sisi browser.

**F3. Domain kamu dipalsuin (spoofing)**
- Serem: orang kirim email "atas nama" kamu.
- Nutup: set **SPF + DKIM + DMARC** di Cloudflare DNS.

**F4. Suntikan ke isi email (injection)**
- Serem: username user dimasukin ke email mentah → bisa nyuntik konten.
- Nutup: **bersihin/escape** semua input user sebelum masuk email.

**F5. Resend mati → nggak ada yang bisa verifikasi/reset**
- Nutup: sediain jalur cadangan (login key / Discord) + retry. Jangan satu-satunya jalan keluar.

### G. Soal Catatan & Privasi

**G1. Password/token kecatat di log**
- Nutup: **jangan pernah** nge-log password atau tiket utuh. Maksimal prefix/hash.

**G2. Endpoint set password buat akun orang lain**
- Serem: body kirim `account_id` orang lain → ganti password orang.
- Nutup: `set-credentials` cuma boleh buat **akun si pemilik sesi** (`sub` dari JWT), bukan dari body.

---

## 6. Plus/Minus keputusan besar

**Pakai sistem `invite_codes` lama (rename "License Key")**
- ➕ Kecil effort-nya, udah teruji, nggak migrasi data.
- ➖ Cuma ganti label; kalau nanti mau key multi-pakai, butuh kerjaan lagi.

**Verifikasi email WAJIB sebelum login**
- ➕ Email pasti beneran punya user; ngurangin spam akun & salah ketik.
- ➖ Nambah friksi; user nunggu email; kalau email nyangkut spam, user bingung. (Butuh deliverability bagus.)

**Paksa akun lama set password + verifikasi — pakai SOFTENER read-only** ✅ (dipilih)
- ➕ Semua akun akhirnya konsisten punya kredensial.
- ➕ Pelanggan existing **nggak kekunci total**: masih bisa masuk lihat dashboard (read-only) sambil belum set password → resiko komplain jauh lebih kecil.
- ➖ Ada window di mana akun lama "setengah jadi" (udah login, belum ada password) — jadi gate read-only-nya **wajib rapet** nutup semua aksi ngubah data (lihat E1).

---

## 7. Urutan kerja yang aman (rollout)

1. **Backup dulu** (`npm run db:backup` di `lua-aegis/`) — wajib sebelum sentuh DB.
2. Bersihin email kembar/kosong yang bermasalah di `accounts`.
3. Jalanin migration `108` (semua **additive** + DROP NOT NULL; aman, tapi tetap backup).
4. Deploy kode (mundur-kompatibel: login key & Discord lama tetap jalan).
5. Set DNS Resend di Cloudflare, test kirim email.
6. Nyalain flow baru.

---

## 8. Yang kamu harus siapin (di luar kode)
- `RESEND_API_KEY` + `EMAIL_FROM` (`noreply@luaegis.net`) di env VPS.
- Record DNS Resend (SPF/DKIM) + DMARC di Cloudflare.

---

## 9. Keputusan final (2 pertanyaan terakhir)
1. **Username pas signup**: **wajib diisi**. Catatan: username = nama tampilan doang, **bukan** identity (yang jadi identity tetap email). Jadi username **boleh kembar**, nggak perlu unik — biar nggak ribet & nggak bocorin "username ini udah dipakai". Validasi: 3–32 char, alfanumerik + `_`.
2. **Friksi akun lama**: **softener read-only** (lihat poin 4 & 6). Akun lama boleh masuk lihat-lihat, aksi ngubah data diblok sampe set password + verifikasi.

---

## 10. Checklist "udah aman belum" (sebelum dianggap kelar)
- [ ] Password: scrypt + salt + `timingSafeEqual` + batas panjang.
- [ ] Login: rate-limit per-IP & per-akun, pesan seragam, anti-timing.
- [ ] Tiket: acak, di-hash di DB, sekali pakai, cepet kadaluarsa.
- [ ] Link email dibangun dari `env.app_url` (anti host-poisoning).
- [ ] Reset/ganti password → `cred_epoch++` (sesi lama mati) + notif email.
- [ ] Forgot/resend: selalu respon netral + rate-limit (anti enumeration & email bombing).
- [ ] `discord_id` nullable → semua pemakainya udah diaudit.
- [ ] Lepas Discord dilarang kalau belum ada password.
- [ ] `set-credentials` cuma buat akun si pemilik sesi.
- [ ] Migration additive + backup + cek email kembar dulu.
- [ ] SPF/DKIM/DMARC keset.
- [ ] Nggak ada password/token kecatat di log.
