# Hub Loader — Penjelasan End-to-End (Bahasa Bayi) (2026-08-02)

Dokumen ini ngejelasin Hub Loader dari nol sampai habis: apa itu, gimana jalannya, sistem apa aja yang kesentuh, dan ide-ide turunannya. Bahasanya sengaja dibikin sesimpel mungkin.

---

# BAGIAN 0 — Apa itu Hub Loader (analogi)

Bayangin lu punya **10 toko** di 10 mall berbeda. Sekarang kalau ada orang mau belanja, lu harus kasih dia alamat toko yang bener satu-satu. Ribet.

**Hub Loader itu resepsionis.** Orang cuma dateng ke satu tempat. Resepsionis lihat *"oh kamu lagi di mall A"*, terus dia yang anterin ke toko yang bener.

- **Satu link** buat semua game.
- User nggak perlu tau link mana buat game mana.
- Lu nambah toko baru, resepsionisnya langsung tau — user nggak perlu dikasih alamat baru.

Sekarang lu udah punya resepsionis, tapi dia **buta huruf dan hafalan**: daftarnya ditulis tangan di file Lua, dan tiap nambah game lu harus tulis ulang bukunya terus fotokopi ke semua orang.

Yang mau kita bikin: resepsionis yang **nanya ke kantor pusat** tiap ada tamu. Jadi bukunya nggak pernah usang, dan tamu nggak pernah bisa nyolong bukunya.

---

# BAGIAN 1 — Cerita lengkap satu klik (end-to-end)

Ini perjalanan dari user pencet tombol sampai script jalan. 12 langkah.

### Langkah 1 — User paste satu link
User buka executor, paste link hub lu. Cuma satu link. Selamanya sama.

### Langkah 2 — Server ngasih file hub
Server lu ngirim file Lua kecil. **Isinya nggak ada daftar game sama sekali.** Cuma kode buat "nanya".

Bandingin sama sekarang: file lu isinya daftar lengkap 10 game + semua URL-nya. Itu yang bahaya.

### Langkah 3 — Hub lihat dia lagi di mana
Kode hub baca dua angka dari Roblox:
- `game.GameId` → nomor **universe** (nomor besar, satu game punya satu)
- `game.PlaceId` → nomor **place** (satu game bisa punya banyak place: lobby, map 1, map 2)

### Langkah 4 — Hub nanya ke server
Hub kirim pesan: *"Aku di universe 6701277882, place 12345. Aku siapa? Aku harus jalanin apa?"*

### Langkah 5 — Server cari di daftar
Server buka tabel binding punya lu. Urutannya:
1. Ada aturan khusus buat **place** ini? Pakai itu.
2. Nggak ada? Ada aturan buat **universe** ini? Pakai itu.
3. Nggak ada juga? Berarti game ini belum disupport.

(Ini persis urutan yang udah lu pakai sekarang di file Lua — cuma dipindah ke server.)

### Langkah 6 — Server ngecek orangnya boleh apa nggak
Kalau game-nya ada, server ngecek: *orang ini punya akses nggak?* Kalau punya, lanjut. Kalau nggak punya, server balas "kamu belum punya ini" + link toko.

### Langkah 7 — Server catat
Apa pun hasilnya, server nyatet: *jam sekian, ada orang di universe X, hasilnya ketemu / nggak ketemu.*

Kalau **nggak ketemu**, itu emas. Artinya ada orang mau main game itu pakai script lu, tapi lu belum punya. Itu daftar belanjaan lu buat bulan depan.

### Langkah 8 — Server balas satu jawaban
Server cuma ngirim **satu** alamat. Bukan sepuluh. User cuma tau alamat game yang dia lagi mainin doang.

### Langkah 9 — Hub jalanin loader beneran
Hub ambil alamat itu, download loader aslinya, jalanin. Dari sini masuk ke jalur yang udah ada sekarang (v9 auth: init → start → heartbeat).

### Langkah 10 — Kalau gagal, jangan diem
Kalau internet ngadat: coba lagi 3x, terus pakai simpanan terakhir di disk, terus baru nyerah dengan pesan jelas.

Sekarang: gagal sekali = "failed to load script", selesai, user bingung.

### Langkah 11 — User lihat notifikasi yang bener
*"Fish It v1.0.0 — loaded"*. Nama gamenya bener, versinya bener, diambil dari database, bukan dari tulisan tangan yang udah basi.

### Langkah 12 — Seller lihat di dashboard
Seller buka dashboard, lihat: berapa orang jalan di game mana, game apa yang paling banyak diminta tapi belum ada, binding mana yang error.

---

# BAGIAN 2 — Sistem yang kesentuh, satu-satu

Ini bagian "sampai ke sistem-sistemnya". Gua urutin dari paling bawah (database) ke paling atas (yang dilihat orang).

## 2.1 — Database (tempat nyimpen)

Butuh **dua tabel baru**. Nggak ngubah tabel yang udah ada, jadi aman.

**Tabel 1: `hubs`** — daftar hub. Satu seller boleh punya beberapa.

| Kolom | Isinya |
|---|---|
| `id` | Nomor unik hub |
| `owner_id` | Punya siapa |
| `name` | Nama, misal "Atomic Hub" |
| `settings` | Pengaturan: mau ngapain kalau game nggak ketemu, teks notifikasi, dll |
| `created_at` | Kapan dibikin |

**Tabel 2: `hub_bindings`** — isi bukunya. Satu baris = satu aturan.

| Kolom | Isinya |
|---|---|
| `hub_id` | Punya hub mana |
| `match_type` | `universe` atau `place` |
| `match_id` | Nomor gamenya |
| `target_type` | `script` (punya sendiri) atau `external_url` (punya orang lain) |
| `target_script_id` | Kalau punya sendiri, script mana |
| `external_url` | Kalau punya orang lain, URL-nya |
| `label` | Nama buat dilihat manusia |
| `enabled` | Nyala / mati (ini kill switch-nya) |
| `priority` | Kalau ada dua aturan bentrok, siapa menang |

### ⚠️ Jebakan nomor — WAJIB dibaca

`match_id` **harus** `bigint` atau `text`. **JANGAN `int4`.**

Kenapa: `int4` cuma muat sampai ~2,1 miliar. Place id di file lu ada yang **132986577553100** — itu 132 triliun. Kalau salah tipe, database bakal error atau ngasih angka ngawur, dan itu persis kejadian overflow yang dulu bikin flood.

### Nomor migrasi
File migrasi terakhir di `core/database/migrations/` adalah **138**. Jadi hub ini pakai **139**.

Sebelum jalanin migrasi apa pun: **backup dulu** (`npm run db:backup` di folder `lua-aegis`).

### Index yang dibutuhin
Server bakal nyari dengan pola: *"cari binding di hub X yang match_type=place dan match_id=Y"*. Jadi butuh index gabungan `(hub_id, match_type, match_id)` biar nggak lemot pas bindingnya udah ratusan.

## 2.2 — DAL (yang ngomong ke database)

Bikin file baru: `core/database/dal/hubs.ts`. Isinya fungsi-fungsi sederhana, ngikutin pola DAL yang udah ada (`projects.ts`, `sessions.ts`):

- `hub_by_id()` — ambil satu hub
- `bindings_by_hub()` — ambil semua binding hub
- `resolve_binding()` — **ini yang penting**: kasih universe + place, balikin satu target
- `create_binding()` / `update_binding()` / `delete_binding()`
- `log_hub_hit()` — nyatet tiap permintaan (ketemu / nggak ketemu)

Aturan DAL di repo lu: terima data mentah, balikin baris bertipe, lempar error kalau gagal. Yang manggil yang mutusin error itu fatal apa nggak.

## 2.3 — Endpoint API (pintu masuk)

**Pintu 1 — buat hub-nya sendiri (dipanggil dari dalam game):**
`POST /api/v9/hub/resolve`

Kenapa v9? Karena v9 itu jalur loader yang sekarang, udah ada amplop terenkripsi + nonce anti-replay. Bikin jalur baru = bikin lubang baru. Numpang yang udah aman.

Yang dikirim: hub id, universe id, place id, identitas sesi.
Yang dibalas: satu target, atau status "belum disupport" / "belum punya".

**Pintu 2 — buat dashboard (dipanggil dari browser seller):**
`/api/v3/hubs/...` — bikin hub, tambah binding, hapus, lihat statistik.

Semua balasan **wajib** pakai amplop standar: `ok_response` / `msg_response` / `err_response`. Jangan pernah nulis `{ success: true }` manual.

**Pintu 3 — file hub-nya:**
`/scripts/v4/hub/[hub_id].lua` — ini yang di-paste user.

Ngikutin pola yang udah ada di `app/scripts/v4/loaders/[script_id]/route.ts`: route-nya cuma satu baris yang manggil controller.

### ⚠️ Jangan lupa middleware
Kalau ada endpoint hub yang dipanggil bot (Bearer token, bukan cookie), **wajib** ditambahin ke `__bot_route_patterns` di `middleware.ts`. Kalau lupa, requestnya kena tolak 401 sebelum sampai ke kode lu, dan lu bakal bingung berjam-jam.

## 2.4 — File Lua hub-nya (yang di-paste user)

File ini harus **kecil dan bodoh**. Makin sedikit yang dia tau, makin aman.

Isinya cuma:
1. Baca `game.GameId` + `game.PlaceId`
2. Kirim ke server
3. Terima jawaban
4. Jalanin
5. Kalau gagal, coba lagi / pakai simpanan / kasih pesan jelas

Yang **nggak boleh** ada di file ini: daftar game, daftar URL, kunci rahasia apa pun.

### Cara nyajiinnya
Di repo lu udah ada dua pola:
- `app/scripts/v4/req/*.luau` — file statis (`luaegisinit.luau`, `_ui.message.luau`)
- `app/scripts/v4/loaders/[script_id]/route.ts` — per-id, ada cache 5 menit

Hub cocoknya pola kedua, karena per-hub bisa beda pengaturan.

### Gerbang browser
Loader lu sekarang nolak request yang bawa `Accept: text/html` (itu ciri browser) dan middleware ngalihin ke `/forbidden`. Hub harus ikut aturan yang sama — jangan bikin pengecualian baru.

## 2.5 — Keamanan (siapa boleh minta apa)

Ini bagian paling harus hati-hati.

**Yang jadi lebih aman:** daftar toko lu nggak lagi dikirim ke klien. Sekarang tiap orang yang megang file hub lu megang peta lengkap 10 target sekaligus.

**Yang tetap bisa dibobol — harus jujur:** orang yang punya hub id tetap bisa nembak nomor universe satu-satu buat manen daftar lu. Cuma jadi lebih repot, bukan mustahil.

Cara ngeremnya:
1. **Rate limit** — satu HWID/sesi cuma boleh nanya sekian kali per menit.
2. **Cuma dari konteks sesi sah** — request telanjang tanpa sesi executor ditolak.
3. **URL berumur pendek** — jawabannya URL bertanda tangan yang mati dalam beberapa menit, bukan URL permanen.
4. **Pola nembak dicatat** — kalau ada yang nanya 200 universe dalam semenit, itu bukan pemain, itu pemetaan. Catat, alert, blokir.

**Jangan dijual sebagai "anti-bocor 100%".** Bilangnya: jauh lebih baik dari sekarang.

## 2.6 — Cache (biar nggak lemot dan nggak mahal)

Loader serve lu udah punya cache bootstrap: 5 menit, maksimal 256 entri, alasannya ditulis panjang di komentar — biar botnet yang nembak satu script nggak maksa server ngitung ulang tiap detik.

Hub butuh perlakuan sama, dua lapis:
- **Cache file hub** — file Lua-nya jarang berubah, cache aman.
- **Cache hasil resolve** — hasil "universe X → target Y" bisa di-cache di Redis beberapa menit. Tapi **wajib langsung dibuang** kalau seller ngubah binding atau matiin game, biar kill switch-nya kerasa instan.

Buat resolve nama game, `core/database/dal/roblox_places.ts` udah punya cache Redis 7 hari — tinggal dipakai.

## 2.7 — Dashboard (yang dilihat seller)

Halaman baru di `app/(dashboard)/`, dan itemnya ditambahin ke `lib/nav_items.tsx` (itu satu-satunya sumber menu, jangan bikin sendiri).

**Halaman 1 — Daftar Hub**
Kartu per hub: nama, jumlah game, link buat di-copy, tombol bikin baru.

**Halaman 2 — Isi Hub**
Tabel binding: ikon game, nama game, script tujuan, versi, status nyala/mati, tombol edit.
Tombol besar: **"+ Tambah Game"** → tempel link Roblox → beres.

**Halaman 3 — Permintaan Game**
Daftar game yang orang buka tapi belum lu support, diurutin dari yang paling banyak. Tiap baris ada tombol *"Bikin script buat ini"*.

**Halaman 4 — Kesehatan Hub**
Binding mana yang error, script mana yang mati, hub mana yang jarang kepakai.

Ikon wajib dari `@solar-icons/react`. Jangan SVG tempel, jangan Lucide.

## 2.8 — Discord bot

Dua bot lu bisa kebagian:

**User-bot (buat pembeli):**
- `/hub` → nampilin daftar game yang disupport + tombol copy link
- Auto-post ke channel kalau seller nambah game baru: *"Sekarang support Blade Ball!"*
- Buyer nanya "support game X gak?" → bot jawab dari data asli

**Admin-bot (buat seller):**
- Notif kalau ada binding yang error
- Ringkasan mingguan: game paling diminta

Semua balasan bot **wajib** Component V2 (`component.build_message`), dan tiap `catch` **wajib** manggil `log_error`. Itu aturan mati di repo lu.

## 2.9 — Analytics & papan permintaan

**Kabar bagus banget:** loader lu **udah** ngirim place id ke server tiap kali auth.

Di `controller/v9/v9.auth_init.controller.ts`, isian `p` bentuknya `"<script_uuid>|<place_id>"`. Jadi pipa datanya udah ada, tinggal dipakai buat hub.

Yang dicatat tiap permintaan hub:
- universe id, place id
- ketemu apa nggak
- kalau ketemu, target mana
- waktu, negara, executor

Dari situ keluar:
- **Papan permintaan** — game paling banyak diminta tapi belum ada
- **Tren** — game mana yang lagi naik
- **Konversi** — dari yang lihat "belum punya", berapa yang jadi beli
- **Kesehatan** — binding mana yang sering gagal

### ⚠️ Jebakan biaya
Jangan simpan satu baris database per permintaan mentah-mentah. Dulu heartbeat v9 pernah bikin egress Supabase nyampe 132GB sebulan. Cara amannya: hitung dulu di memori/Redis, simpan ringkasannya per jam. Detail mentah cukup disimpan sebentar terus dibuang.

## 2.10 — Webhook & alert

`project_settings` lu udah punya tiga slot webhook: `exec_logs_wh`, `alert_logs_wh`, `deploy_logs_wh`.

Hub tinggal numpang `alert_logs_wh` buat:
- binding mati / script tujuan error
- lonjakan aneh (satu orang nanya 500x)
- game baru masuk papan permintaan dengan angka tinggi

Ingat: URL webhook harus lewat enkripsi (`webhook_cipher.ts`) dan disamarkan pas ditampilin.

## 2.11 — Deploy & rollout

Urutan aman:
1. Backup database
2. Jalanin migrasi 139
3. Deploy kode (endpoint + dashboard), tapi fiturnya **masih ketutup**
4. Buka buat satu hub punya lu sendiri, tes
5. Jalanin file hub baru berdampingan sama yang lama — link lama tetap hidup
6. Baru sebar link baru

**Jangan** matiin file hub lama begitu link baru jalan. Orang masih pakai yang lama berbulan-bulan.

## 2.12 — Testing

Yang wajib dites (tulis tesnya dulu, baru kodenya):

**Unit:**
- Place menang atas universe
- Kalau nggak ada dua-duanya → status "belum disupport", **bukan** default asal
- Binding mati → dianggap nggak ada
- Nomor besar (132 triliun) nggak rusak

**Integrasi:**
- Endpoint resolve balikin amplop yang bener
- Rate limit beneran ngerem
- Ganti binding → cache langsung buang

**End-to-end:**
- Hub jalan di game yang disupport → script jalan
- Hub jalan di game yang nggak disupport → pesan jelas, bukan script asal
- Server mati → hub pakai simpanan lokal, nggak crash

---

# BAGIAN 3 — SUPER BANYAK IDE

Dikelompokin biar gampang dipilih.

## A. Cara nambah game (biar gampang banget)

1. **Tempel link Roblox** — tempel `roblox.com/games/6701277882/...`, server resolve sendiri nomor + nama + ikon.
2. **Impor file hub lama** — tempel file Lua lu yang sekarang, sistem baca sendiri semua binding-nya. Sekali klik pindah semua.
3. **Tebak dari eksekusi** — *"Script ini 94% jalan di Fish It. Bind?"* Data `place_id` udah ada di analytics.
4. **Tempel banyak sekaligus** — 20 link sekali paste, jadi 20 binding.
5. **Satu script banyak game** — Fisch punya banyak place; satu script boleh dipasang ke banyak nomor.
6. **Ikut otomatis** — kalau game nambah place baru, otomatis kebawa karena universe induknya udah ke-bind.
7. **Mode draft** — susun binding dulu, lihat simulasinya, baru dinyalain.
8. **Tes tanpa masuk game** — tombol *"kalau ada orang di universe X, hasilnya apa?"*
9. **Duplikat hub** — bikin hub tes yang isinya sama.
10. **Hub bawaan buat reseller** — reseller dapet hub sendiri yang isinya cuma game yang dia boleh jual.

## B. Waktu jalan (routing pinter)

11. **Place menang atas universe** — kayak sekarang, tapi diurus server.
12. **Prioritas manual** — kalau dua aturan bentrok, seller yang nentuin.
13. **Aturan bersyarat** — beda target berdasarkan jam, negara, atau executor. Contoh: executor jelek dapet versi ringan.
14. **Rilis bertahap** — 10% user dapet versi baru dulu, kalau aman baru semua.
15. **Fallback berantai** — target 1 mati → coba target 2 → baru nyerah.
16. **Pesan waras** — game nggak disupport = pesan jelas + link, bukan `cedit` nyasar.
17. **Simpanan lokal** — `writefile` hasil terakhir buat jaga-jaga server nggak kejangkau.
18. **Retry pinter** — 3x dengan jeda naik, bukan langsung nyerah.
19. **Notifikasi bener** — nama game + versi diambil dari database, bukan tulisan tangan.
20. **Status "segera hadir"** — game terdaftar tapi belum siap, user dapet *"lagi digarap"*.
21. **Nunjuk ke URL luar** — hub bisa nunjuk ke luarmor. Lu udah lakuin itu; jadiin resmi.

## C. Keamanan

22. **Katalog nggak pernah dikirim** — ini alasan utama pindah ke server.
23. **URL berumur pendek** — mati dalam beberapa menit.
24. **Rate limit per HWID** — nembak cepat = direm.
25. **Deteksi pemetaan** — nanya 200 universe semenit = bukan pemain.
26. **Hub token bisa dirotasi** — bocor? ganti, yang lama mati.
27. **Hub per-orang** — tiap pembeli dapet link hub sendiri. Kalau bocor, ketauan bocor dari siapa.
28. **Binding umpan (honeypot)** — daftarin game palsu yang cuma ada di hub tertentu. Kalau ada yang manggil game palsu itu, lu tau persis hub siapa yang dibocorin. Ini murah tapi ampuh.
29. **Cuma dari konteks executor** — request browser/curl telanjang ditolak.
30. **Nyambung ke Tamper Shield** — sinyal aneh dari hub masuk ke sistem deteksi yang sama.

## D. Data & wawasan

31. **Papan permintaan game** — yang paling berharga. Jawab *"bikin script apa selanjutnya"* pakai data, bukan feeling.
32. **Tren naik-turun** — game yang lagi meledak minggu ini.
33. **Peta negara** — hub dipakai paling banyak di mana.
34. **Jam ramai per game** — buat nentuin kapan rilis update.
35. **Papan kesehatan** — binding mati, script error, hub nganggur.
36. **Corong konversi** — lihat "belum punya" → klik → beli, berapa persen.
37. **Bandingin game** — game mana yang user-nya paling betah.

## E. Duit

38. **Link toko pas belum punya** — jualan di dalam executor.
39. **Bundle** — *"beli semua game, hemat 40%"*.
40. **Hub reseller** — reseller sebar hub sendiri, penjualannya kecatat.
41. **Slot promo di hub** — game baru lu ditonjolin ke semua user lama.
42. **Uji coba lewat hub** — game yang belum dibeli boleh dicoba 10 menit.

## F. Operasional

43. **Kill switch per game** — Roblox update, script rusak → matiin satu game aja, sisanya tetap jalan.
44. **Mode perbaikan + pesan sendiri** — *"lagi diperbaiki, ~2 jam"*.
45. **Alert ke Discord** — binding mati langsung ngasih tau.
46. **Balikin versi (rollback)** — salah bind, satu klik balik.
47. **Catatan perubahan** — siapa ngubah binding apa, kapan. Penting karena udah ada fitur kolaborasi.
48. **Binding terjadwal** — nyala otomatis jam 8 malam buat rilis serentak.

## G. Bot Discord

49. **`/hub`** — daftar game yang disupport + tombol copy.
50. **Auto-umumin game baru** — seller bind, bot langsung post ke channel.
51. **Bot jawab "support gak?"** — jawabannya dari data asli.
52. **Ringkasan mingguan** — bot DM seller: game paling diminta minggu ini.

## H. Pengalaman pakai

53. **Halaman publik daftar game** — buat dishare, sekalian branding.
54. **Link pendek** — `luaegis.net/h/atomic` lebih enak dari UUID panjang.
55. **Notifikasi in-game rapi** — pakai `_ui.message.luau` yang udah ada, bukan `SetCore` polos.
56. **Riwayat user** — user lihat game apa aja yang pernah dia jalanin.

---

# BAGIAN 4 — Apa yang bisa rusak (dan jawabannya)

| Yang rusak | Akibatnya | Jawabannya |
|---|---|---|
| Server hub mati | Semua orang nggak bisa main | Simpanan lokal + pesan jelas |
| Salah bind | Orang dapet script salah | Mode draft + simulasi + rollback |
| `match_id` pakai int4 | Database error / angka ngawur | Pakai bigint/text (jebakan 132 triliun) |
| Nyatet tiap request | Tagihan Supabase meledak | Ringkas per jam, jangan simpan mentah |
| Cache nggak dibuang | Kill switch nggak kerasa | Buang cache tiap binding berubah |
| Lupa middleware | Endpoint bot kena 401 | Tambahin ke `__bot_route_patterns` |
| Orang manen katalog | Daftar game lu bocor | Rate limit + honeypot + deteksi pola |
| Link lama dimatiin | User lama putus | Biarin hidup berdampingan lama |

---

# BAGIAN 5 — Urutan bangun

**Fase 1 — Bisa dipakai (inti)**
Tabel + DAL + endpoint resolve + file hub + halaman binding + tempel link Roblox + impor file lama + pesan waras kalau nggak ketemu.
→ Hasilnya: lu berhenti ngedit file tangan, dan katalog lu berhenti bocor.

**Fase 2 — Jadi pinter**
Papan permintaan game + kill switch per game + alert Discord + cache lokal.
→ Hasilnya: hub mulai ngasih tau lu harus bikin apa selanjutnya.

**Fase 3 — Jadi duit & tahan banting**
Routing sadar kepemilikan + link toko + fallback berantai + rilis bertahap + hub per-orang + honeypot.

**Fase 4 — Enak dipakai**
Bot `/hub` + halaman publik + link pendek + notifikasi rapi + hub reseller.

---

# BAGIAN 6 — Yang harus lu putusin dulu

1. **Satu hub atau banyak hub per seller?** (Saran: banyak — buat pisahin publik vs reseller)
2. **Hub gratis buat semua plan, atau fitur plan atas?**
3. **Boleh nunjuk ke URL kompetitor?** (Saran: boleh — itu jalur masuk orang pindah ke lu)
4. **Game nggak disupport → diem, pesan, atau link toko?** (Saran: pesan + link)
5. **Hub per-orang dari awal, atau hub bersama dulu?** (Saran: bersama dulu, per-orang di fase 3)

---

Catatan penutup: dokumen ini masih **ide dan rencana kasar**, belum spec. Fitur ini nyentuh jalur loader serve yang dipakai semua customer bayar, jadi sebelum nyentuh kode wajib lewat design flow + threat model sendiri — khususnya bagian pemetaan katalog dan perilaku pas server nggak kejangkau.

Copy lokal: `docs/superpowers/brainstorms/2026-08-02-hub-loader-end-to-end-bahasa-bayi.md`
