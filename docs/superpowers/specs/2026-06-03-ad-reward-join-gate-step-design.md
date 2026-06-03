# Ad-Reward — Join Server jadi step sendiri

**Tanggal:** 2026-06-03
**File yang disentuh:** `lua-aegis/app/ad-reward/[slug]/landing.client.tsx` (cuma ini)
**Backend/API:** tidak ada perubahan

## Masalah

Buat reward yang wajib join Discord server, setelah Sign in with Discord visitor
**langsung mendarat di section "Get Key for ..."**. Syarat join server cuma muncul
sebagai kotak inline kecil di atas tabel key — gampang ke-skip, dan tombol Start jadi
saingan visual utama. User pengen syarat join itu **diangkat jadi satu layar penuh
sendiri** ("Join {Server} first") yang muncul sebelum section Get Key.

## Lingkup

- **Estetika tetap sama persis** — dark glass, foto background, font Cursor Gothic,
  ikon Solar. Tidak ada perombakan visual.
- Yang dirombak: **urutan/alur** + promosi gate jadi state panel penuh.
- Hanya layer presentasi. Semua logika kripto/session/fingerprint/endpoint
  (`/b /i /s /f /k /m`), flow Start + ad-chain, tabel key, dan semua state
  block/blacklist/cooldown **tidak disentuh**.

## Alur baru (reward wajib join)

```
Verify → Privacy → Sign in with Discord → [BARU] Join {Server} first → Get Key
```

## State panel baru: `servergate`

Disisipin di state machine, tepat **setelah** `signin` (needs_discord) dan **sebelum**
`main`. Muncul saat: `needs_gate && signed_in && (!server_ok || just_verified)`.

Tiga sub-tampilan di dalamnya:

1. **Checking** — saat probe membership pertama (silent) masih jalan (`!checked_once`):
   tampil `DotLoader` + "Checking your membership…".
   Tujuannya: member lama **ga ke-flash** layar Join sedetik sebelum lompat ke Get Key.
2. **Join** — `checked_once && !server_ok`:
   - icon server (`discord_server_icon_url`, fallback tile huruf)
   - judul: **"Join {server} first"** (varian tag / dua-duanya digabung)
   - subjudul: alasan singkat harus join
   - tombol putih **Join Server →** (`discord_server_invite`, target `_blank`)
   - tombol ghost **"I've joined — verify"** → `check_membership({ manual: true })`,
     jadi "Checking…" saat ngecek
   - baris feedback: `need_join` / `need_tag` / `unavailable` (copy reuse)
3. **Success** — `server_ok` (cuma kejadian pas `just_verified`):
   check glyph + "You're in" + "Taking you to your key…", lalu **auto-lanjut** ke Get Key
   begitu `just_verified` habis (~1.6s, timer yang udah ada).

## Yang dibuang

- Kotak inline "Discord server required" di dalam `main` (lines ~1504–1616).
  Udah redundant — kalau gate belum kelar, `main` ga pernah ke-render.
- `gate_blocking` di tombol Start + tombol row. Karena `main` cuma render saat gate
  udah lewat, guard ini mati. Gate server-side di `/s` tetap jadi otoritas sebenarnya.

## Catatan perilaku

- **Member lama** (udah join): landing → loader sebentar → langsung Get Key (tanpa beat sukses).
- **Member baru**: loader → layar Join → klik Join → balik tab / klik verify →
  beat "You're in" → Get Key.
- **Keluar server di tengah** (`/s` balikin `DISCORD_SERVER_REQUIRED`): `server_ok`
  di-set false → panel otomatis balik ke `servergate` (udah ke-wire).
- Copy semua **English** (aturan product copy). Tidak ada perubahan endpoint, jadi
  middleware allowlist & rebuild loader tidak relevan.
