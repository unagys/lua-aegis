# Audit Loader Bypass Lua Aegis

Tanggal: 2026-06-03

## Ringkasan

Posture yang dipakai adalah Strict Balanced. Jalur yang jelas bisa dipakai untuk melewati auth, key check, HWID check, atau delivery gate dibuat fail-closed. Jalur yang rawan false-positive dari drift fingerprint executor tetap audit-only selama tidak mengirim script body.

Kesimpulan utama: `wrap_script_static` bukan security boundary final. Wrapper membantu anti-tamper dan injeksi env runtime, tetapi bukti auth final harus datang dari server: v9 envelope, nonce sekali pakai, session binding, Luraph, format-2 storage, dan per-session rekey.

## Threat Model

Tier 1 - caller luar tanpa key valid:
- Target: panggil endpoint loader langsung, replay URL, atau minta blob dari browser/cURL.
- Mitigasi utama: UA gate, v9 encrypted envelope, nonce, key resolution, dan v8 kill-switch saat phase-out.

Tier 2 - user valid yang ingin membagikan loader atau script:
- Target: share key, session, cdn_key, atau blob hasil delivery.
- Mitigasi utama: session binding, HWID/IP audit, per-session rekey, marker-only preload, dan obfuscation.
- Batas realistis: user yang memang sudah authorized bisa melihat artifact runtime di client. Tidak ada client-side wrapper yang bisa menjamin anti-dump absolut.

Tier 3 - attacker di runtime executor:
- Target: hook `loadstring`, `pcall`, `debug`, `getgenv`, atau env injection.
- Mitigasi utama: wrapper anti-tamper, Luraph, server-side session binding, dan tidak menaruh plaintext static di `/pl`.
- Batas realistis: executor layer punya privilege tinggi. Wrapper mempermahal dan memperlambat patching, bukan menggantikan auth server.

Tier 4 - compromise infra atau secret:
- Target: R2 object, `BOOTSTRAP_SECRET`, session secret, service role, atau logs.
- Mitigasi utama: format-2 inner encryption, secret rotation, least-privilege, audit log, dan backup sebelum bulk mutation.

## Flow Auth Saat Ini

1. Loader mengambil bootstrap v4 yang sudah digate oleh UA allowlist.
2. v9 `/auth/init` memvalidasi key, project, loader version, ban state, dan HWID policy.
3. v9 `/auth/start` mengaktifkan pre-session, membuat `cdn_key`, `ws_token`, `cdn_marker` legacy, dan body re-keyed `s` bila format-2 atau `LUA_AEGIS_FMT1_REKEY=1` aktif.
4. v9 `/pl` mengirim marker untuk format-2 dan format-1-rekey. Endpoint ini tidak lagi memberi blob runnable pada mode tersebut.
5. v9 heartbeat memperpanjang session dan mengirim outbound message. Binding drift di heartbeat tetap audit-only agar user legit tidak kena ban karena fingerprint executor berubah.
6. v9 `script_serve` hanya mengirim script body untuk session yang valid, started, dan cocok binding-nya. HWID `mismatch` atau `unbound` ditolak tanpa auto-ban.

## Confirmed Risks Yang Ditutup

### v8 Kill-Switch Belum Lengkap

Sebelum hardening, `LUA_AEGIS_V8_DISABLED=1` hanya menutup sebagian jalur v8. Setelah patch, flag yang sama berlaku untuk:
- `/api/v8/init/:uuid.lua`
- `/api/v8/loaders/:hash.lua`
- `/api/v8/auth/init`
- `/api/v8/auth/start/:session`
- `/api/v8/heartbeat` GET dan POST
- `/api/v8/pl`
- `/api/v8/preload/:script_uuid` yang sudah retired
- `/api/v8/script/:session`

Semua jalur loader-facing v8 mengembalikan plain text `OUTDATED_LOADER` dengan status `410` saat flag aktif.

### Format-1 Masih Bisa Mengandalkan Blob Legacy

Format-1 tetap ada untuk rollout, tetapi `LUA_AEGIS_FMT1_REKEY=1` membuat `/pl` mengirim marker dan `/auth/start` mengirim body re-keyed `s`. Loader lama yang belum lulus version guard akan menerima `OUTDATED_LOADER`.

### `script_serve` Audit-Only Pada Binding Mismatch

Endpoint `script_serve` adalah jalur delivery script body, jadi sekarang fail-closed pada `mismatch` dan `unbound`. Tidak ada auto-ban dari jalur ini, tetapi session yang mismatch di-force-expire supaya token yang bocor tidak bisa dicoba ulang.

### Wrapper Terlalu Mudah Dibaca Sebagai Boundary Auth

Komentar/kontrak wrapper dirapikan. Wrapper memvalidasi arity, bentuk `cdn_key`, env injection, dan beberapa sinyal tamper runtime. Perlindungan leak utama tetap ada di server delivery dan storage, bukan di wrapper saja.

## Residual Risks

User valid tetap bisa mencoba dump artifact setelah script masuk ke client. Ini risiko inheren pada produk yang menjalankan code di environment milik user.

Luraph dan wrapper bisa menaikkan biaya reverse engineering, tetapi tidak boleh dianggap "uncrackable". Jangan taruh secret backend, token permanen, atau logic bisnis yang tidak boleh pernah terlihat di user script.

HWID spoofing di executor layer masih mungkin. Karena itu heartbeat v9 tidak auto-ban saat fingerprint drift, sedangkan delivery body dibuat fail-closed.

R2 object format-1 lama tetap perlu rencana migrasi bila ingin posture maksimum. Kalau nanti melakukan backfill massal ke format-2, jalankan `npm run db:backup` dulu karena itu bulk mutation.

## Rollout Operasional

Repo ini tidak menyimpan production env manifest. Set flag berikut di provider deploy, bukan di `.env.local`.

1. Deploy patch server.
2. Build loader baru dan set `.format2_min_loader_version` ke versi loader yang sudah bisa menerima `s`.
3. Aktifkan `LUA_AEGIS_FMT1_REKEY=1`.
4. Aktifkan `LUA_AEGIS_OBF_FORMAT2=1` untuk upload script baru.
5. Pantau log `OUTDATED_LOADER`, `binding_mismatch`, `binding_unbound`, dan preload marker selama rollout.
6. Setelah v8 traffic rendah atau nol, aktifkan `LUA_AEGIS_V8_DISABLED=1`.
7. Jika perlu backfill existing script ke format-2, lakukan sebagai deployment terpisah dengan backup lebih dulu.

## Jawaban Praktis: Apakah User Script Bisa Dibobol?

Bisa, dalam batas tertentu, kalau attacker adalah user valid yang sudah menjalankan script di executor miliknya dan punya tooling untuk inspeksi runtime. Yang realistis untuk dicegah adalah bypass tanpa auth, replay dari session/URL bocor, dan mengambil blob runnable dari preload legacy.

Target posture yang masuk akal: attacker tidak bisa melewati auth/key/HWID hanya dengan skip step loader, tidak bisa pakai v8 saat phase-out aktif, dan tidak mendapat body runnable dari `/pl` saat format-2 atau format-1-rekey aktif. Untuk attacker runtime kelas tinggi, fokusnya adalah memperlambat, membuat patch tidak stabil, dan mendeteksi sinyal abuse tanpa ban false-positive yang merusak user legit.
