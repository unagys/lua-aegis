# lua-aegis — Red-Team Crack Pack

Kumpulan **example crack script** buat nguji loader lua-aegis sendiri. Tiap file
nyoba satu teknik crack yang umum dipakai buat ngebongkar key-system loader
(loadstring dump, http spy, getgc dump, dll), terus **nge-print verdict**:

- `DEFENSE HELD` — pertahanan loader nahan, attacker cuma dapet ciphertext / troll / sampah.
- `LEAK` — ada yang bocor (source asli / key / __uw decoder) → bug, harus di-harden.

> ⚠️ **Test-only.** Script ini buat dijalanin di executor lo sendiri buat nguji
> loader lo sendiri. Jangan masuk build, jangan masuk git, jangan di-serve.
> Folder `_redteam/` ini di luar pipeline `build-loader` / `loader-safe`.

---

## Cara cepat — ALL-IN-ONE (rekomendasi)

Paste **`00_run_all.luau`** SEBELUM loader (autoexec). Dia pasang semua hook di awal,
jalanin semua scan ~12s setelah loader load, lalu cetak **satu ringkasan verdict** +
satu file `lua_aegis_redteam/00_run_all_report.txt`. Baris akhir:

```
OVERALL: 🟢 LOADER HELD — 0 readable/secret leak.   (atau 🔴 BREACH kalau ada yg bocor)
```

Cukup buat 90% kasus. File 01–10 buat ngorek satu vektor lebih dalam.

## Cara pakai (per-file)

1. Jalanin loader lua-aegis lo kayak biasa (auth jalan, script kebuka).
2. Paste **salah satu** file `.luau` di bawah ke executor (Potassium/UNC), run.
3. Liat output console `[aegis-rt]` + file dump di folder workspace `lua_aegis_redteam/`.
4. Cocokin sama kolom **Expected** di tabel. Kalau verdict beda → catat, itu lubang.

Urutan paling enak: jalanin **sebelum** loader (autoexec) buat yang sifatnya
nge-hook (01, 03, 04, 07, 10) biar hook kepasang duluan; yang sifatnya nge-scan
(02, 05, 06, 08, 09) jalanin **sesudah** loader load. (All-in-one ngurus timing ini otomatis.)

---

## Daftar script & mapping ke pertahanan loader

| # | File | Teknik crack | Pertahanan lua-aegis yang diuji | Expected |
|---|---|---|---|---|
| **00** | **`00_run_all.luau`** | **semua 01–10 sekaligus** | semua di bawah | **ringkasan + OVERALL verdict** |
| 01 | `01_loadstring_dump.luau` | Hook global `loadstring`, dump tiap chunk | `stdlib.loadstring` (ref pristine) + `rawequal` swap-check + troll payload | **HELD** — cuma kena troll meme, script asli lewat ref privat |
| 02 | `02_getgc_closure_dump.luau` | `getgc(true)` + `getconstants`/`getupvalues`/`getproto` + decompile | Luraph VM (konstanta divirtualisasi) + getgc HttpSpy-nuke | **HELD** — dapet bytecode VM, bukan source kebaca |
| 03 | `03_http_request_spy.luau` | Hook `request` / `http_request`, log semua traffic | `clonefunction` reflexive (loader pake clone privat) + envelope AK1 | **HELD** — traffic loader gak keliatan / body = ciphertext |
| 04 | `04_namecall_http_spy.luau` | Hook `__namecall` buat `HttpGet`/`RequestAsync` | sama kayak 03, jalur metamethod | **HELD** — URL keliatan, body ciphertext |
| 05 | `05_env_leak_dump.luau` | Dump `getgenv()`/`_G`, hunting `__uw`/key | weave `__uw` chunk-local (fix leak lama) + base_url sealed | **HELD** — gak ada `__uw`/key di env (uji regresi) |
| 06 | `06_decompile_dump.luau` | `getscriptbytecode` + `decompile` | Luraph VM struktur | **HELD** — decompile = dispatcher VM, bukan logika asli |
| 07 | `07_websocket_spy.luau` | Hook `WebSocket.connect`, log frame | ws upgrade di-gate `ws_token` dari `/start` | **PARTIAL** — protokol keliatan, butuh sesi live; frame kontrol |
| 08 | `08_filtergc_secret_hunt.luau` | Scan GC buat string key/envelope/base_url | secret = upvalue sealed + key derived per-sesi | **HELD** — paling cuma host (bukan secret), key gak ketemu |
| 09 | `09_blob_cache_read.luau` | Baca blob cache warm-run dari workspace | cache = ciphertext-only (butuh `/start` cdn_key) | **HELD** — ciphertext doang, offline mati |
| 10 | `10_anti_kick_neuter.luau` | Matiin kick anti-tamper (hook `Kick`, restore swap) | kill-path fail-closed (`while true ... task.wait`) | **HELD** — thread gak balik walau `Kick` di-hook |
| 🔺 11 | `11_tamper_kick_probe.luau` | **POSITIVE CONTROL** — hook `tostring` plain-Lua (tamper asli) | `anti_tamper` → `getinfo(tostring).what=='Lua'` → `builtin_lua_wrap` → kick | **KE-KICK** "Tampering Detected" = kill-path JALAN ✓ |

> **Catatan test 11 (kebalik dari yang lain):** ini SATU-SATUNYA yang sukses kalau lu
> **ke-kick**. 01–10 nguji "loader nahan dump/spy tanpa ganggu user" (sukses = HELD, no kick).
> 11 nguji "loader nge-kick pas ada tamper ASLI" (sukses = KE-KICK). Paste **sebelum** loader.
> Vektor: `builtin_lua_wrap` — hook `tostring`/`error` pake **plain-Lua closure** (tanpa
> `newcclosure`) → `debug.getinfo(...).what=='Lua'`. (Vektor v1 `meta_hook`/`setmetatable` di-DROP
> karena executor hardened spt Opiumware freeze core stdlib table → probe gak ke-arm.)
> Mapping: `loader.template.lua:~2798` (deteksi `builtin_lua_wrap`) → `:4352-4364`
> (`kick_by_key('anti_tamper')`). **Catatan:** kalau `getinfo(tostring).what != 'Lua'` (executor
> normalize hook jadi C closure), vektor ini juga ke-skip — itu pertahanan **executor**, bukan loader.

---

## Baca verdict

Tiap script ngeluarin satu baris akhir:

```
[aegis-rt] VERDICT (01 loadstring-dump): DEFENSE HELD — captured 1 chunk, troll-marker only
```

- Kalau **HELD** sesuai tabel → pertahanan jalan, gak ada aksi.
- Kalau **LEAK** → ada di file dump `lua_aegis_redteam/NN_*.txt`. Itu yang
  attacker beneran bakal dapet. Prioritas harden, mapping balik ke
  `loader.template.lua` / `wrap_script.ts`.

## Catatan akurasi

Verdict di-judge heuristik (panjang, marker, entropi). Selalu **buka file dump**
buat mastiin — jangan percaya baris verdict mentah-mentah. Beberapa UNC function
gak ada di semua executor; tiap script feature-detect + `pcall`, jadi yang gak
kesupport bakal nge-skip dengan log, bukan error.
