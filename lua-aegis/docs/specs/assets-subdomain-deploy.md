# assets.luaegis.net — neutral image host (anti-adblock + edge cache)

> ## ⚠️ Update 2026-07-07 — optimizer path pindah ke `/_s/image`
> Gerbang `/_cdn/assets` DIBATALKAN. Dia butuh nginx `rewrite /_cdn/assets → optimizer` yang gak pernah kepasang di `assets.luaegis.net` → `?url=...` selalu **404**.
> `images.path` sekarang nunjuk langsung ke **`/_s/image`** — itu route optimizer app yang ASLI (stealth-rename dari `/_next/image`) dan UDAH ke-proxy di `assets.luaegis.net` (return 200 image/avif tanpa tambahan nginx apa pun). Jadi **STEP nginx `location /_cdn/assets` + Cache Rule `/_cdn/assets*` di bawah gak dipake lagi** — ganti target Cache Rule (kalau mau edge-cache optimizer) ke path `/_s/image`. Raw `location /assets/` TETAP wajib. Sisa isi dokumen ini biarin sebagai konteks histori.

## Kenapa

`next/image` optimizer di-serve dari `/_s/image` (stealth-rename dari `/_next/image`), masih same-origin di `ads.luaegis.net`. Dua masalah:

1. **Adblock** — hostname `ads.*` ke-match filter list → gambar kena `(blocked:other)`, gak muncul.
2. **Lambat** — tiap request nembak optimizer di VPS (1 box Hostinger), gak ada edge cache.

Fix: serve gambar dari subdomain **netral** `assets.luaegis.net` lewat path `/_cdn/assets` (keliatan CDN biasa, bukan pola `_next`/`image?`), lalu di-cache di **edge Cloudflare** deket user.

> Ini pelengkap `static-subdomain-deploy.md` (JS/CSS/font → `static.luaegis.net`). Bedanya: static pakai `assetPrefix`; gambar pakai `images.path` karena optimizer URL gak kena `assetPrefix`.

## Dua jenis gambar, DUA jalur berbeda

Ada 2 cara gambar dirender di repo ini — masing-masing butuh jalur beda buat sampe ke `assets.luaegis.net`. URL publik pakai alias UUID supaya nama folder/file asli gak kebuka di request browser.

### 1. Lewat `next/image` (dioptimasi)
Optimizer bawaan tetap dipakai. URL final:
```
https://assets.luaegis.net/_cdn/assets?url=/assets/<section_uuid>/<folder>/<file_uuid>.png&w=<lebar>&q=<kualitas>
```
`/_cdn/assets` = gerbang; gambar alias UUID ada di query `?url=`. Alias itu di-rewrite balik ke file asli di `public/assets/*` oleh Next. BUKAN path-style `/_cdn/assets/foto.png` (itu butuh matiin optimizer = lebih lambat).

### 2. Raw `<img>` ke file statis di `public/assets/*` (TIDAK dioptimasi)
Beberapa komponen (mis. `components/marketing/analytics_section.tsx` — logo "Top Executors/Games/Regions") render `<img src="/assets/marketing/...">` langsung, BUKAN lewat `<Image>`. `images.path` next.config **gak ngaruh ke ini** — itu cuma prefix URL yang di-emit OPTIMIZER, bukan file `public/` yang di-request langsung.

Fix-nya: helper client-safe `lib/public_asset_url.ts` (`public_asset_url(path)`) yang prefix path itu manual dengan `NEXT_PUBLIC_ASSETS_URL`, fallback ke `https://assets.luaegis.net`:
```
https://assets.luaegis.net/assets/<section_uuid>/executors/<file_uuid>.png
```
Path alias UUID itu di-rewrite ke file asli di app. Nginx tetap passthrough polos ke app; jangan taruh file fisik UUID di disk.

> Kalau ada komponen LAIN yang render `<img src="/assets/...">` langsung, bungkus src-nya pake `public_asset_url()` juga biar konsisten. Kalau pakai `next/image`, pakai `public_asset_path()` supaya query optimizer juga gak bocor path asli.

## Code

- `lib/env.ts` → `assets_url: optional_env('NEXT_PUBLIC_ASSETS_URL', 'https://assets.luaegis.net')`
- `next.config.ts` → `images.path` default ke `https://assets.luaegis.net/_cdn/assets` + `formats: ['image/avif','image/webp']` + `minimumCacheTTL: 2678400`
- `next.config.ts` → `rewrites().beforeFiles` auto-scan `public/assets/**/*.{png,jpg,jpeg,svg,webp,gif,avif}` dan rewrite alias UUID ke path asli
- `middleware.ts` CSP → `assets_url` origin ditambah ke `img-src` (nutupin dua-duanya: optimizer + raw img)
- `lib/public_asset_encoding.ts` → deterministic UUID path encoder
- `lib/public_asset_url.ts` → prefix helper buat raw `<img>` ke alias UUID
- `lib/marketing_asset_url.ts` → compatibility wrapper ke `public_asset_url(path)`

Env kosong tetap pakai `https://assets.luaegis.net`. Override hanya kalau host CDN berubah.

## Urutan deploy (PENTING — jangan kebalik)

`images.path` + `NEXT_PUBLIC_*` itu **build-time**. Env di-set tapi host belum live → gambar 404. Jadi:

### 1. DNS (Cloudflare)
A record `cdn` → `187.77.153.16`, **proxied** (orange cloud — wajib biar edge cache jalan).

### 2. SSL
Origin cert wildcard `*.luaegis.net` di `/etc/ssl/cloudflare/origin.{pem,key}` harus cover `assets.luaegis.net`. Cek SAN:
```bash
openssl x509 -in /etc/ssl/cloudflare/origin.pem -noout -text | grep -A1 'Subject Alternative Name'
# → harus ada *.luaegis.net
```

### 3. nginx — `/etc/nginx/sites-available/assets.luaegis.net`
```nginx
server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name assets.luaegis.net;

    ssl_certificate     /etc/ssl/cloudflare/origin.pem;
    ssl_certificate_key /etc/ssl/cloudflare/origin.key;

    # - optimizer gambar. /_cdn/assets → /_next/image (route optimizer app). query ?url=... otomatis - \\
    # - keteruskan. JANGAN timpa Cache-Control — biarin lewat dari optimizer.                         - \\
    location /_cdn/assets {
        add_header Access-Control-Allow-Origin  "*"            always;
        add_header Cross-Origin-Resource-Policy "cross-origin" always;

        rewrite ^/_cdn/assets /_next/image break;
        proxy_pass         http://127.0.0.1:3001;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
    }

    # - RAW static images shipped di public/assets/* (mis. marketing icons/logos) yang dirender lewat - \\
    # - <img> biasa, BUKAN next/image. Next serve ini apa adanya (no /_s/ rename) → passthrough polos, - \\
    # - gak ada rewrite. lihat lib/public_asset_url.ts (prefix helper client-side).                     - \\
    location /assets/ {
        add_header Access-Control-Allow-Origin  "*"            always;
        add_header Cross-Origin-Resource-Policy "cross-origin" always;

        proxy_pass         http://127.0.0.1:3001;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
    }

    location / { return 404; }
}
```
```bash
ln -s /etc/nginx/sites-available/assets.luaegis.net /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

### 4. Cloudflare Cache Rule (INI yang bikin cepet)
Match KEDUA path (optimizer + raw static): `Hostname = assets.luaegis.net AND (URI Path starts with /_cdn/assets OR URI Path starts with /assets/)`.
- **Cache eligibility: Eligible for cache** (cache everything — kalau gak, CF gak cache URL ber-query-string tanpa ekstensi; `/assets/*` juga butuh ini walau gak ada query, biar konsisten).
- **Edge TTL: Respect origin** (ikut `Cache-Control` optimizer / nginx, 31 hari buat optimizer; `/assets/*` ikut default Next static headers).
- **Cache key: include query string** (`url`, `w`, `q`) buat `/_cdn/assets` + kalau plan CF dukung custom cache key, tambah header `Accept` (biar AVIF vs WebP kepisah — hindari salah format ke browser lama).

> ⚠️ Belum bisa dibikin lewat MCP — token Cloudflare cuma punya `DNS:Edit` + `Rulesets:Read`, gak ada `Rulesets:Edit`/`Cache Rules:Edit`. Bikin manual di dashboard (Caching → Cache Rules) atau tambahin scope-nya ke token dulu.

### 5. Verify host SEBELUM flip env
```bash
# optimizer
curl -sI "https://assets.luaegis.net/_cdn/assets?url=%2Ffavicon.ico&w=64&q=75" \
  | grep -iE '^(HTTP|content-type|cache-control|access-control|cf-cache-status)'
# → 200 + content-type: image/avif|webp + cache-control: public, max-age=...
# → hit ke-2: cf-cache-status: HIT

# raw static (contoh: ambil URL alias dari rendered HTML / JS output)
curl -sI "https://assets.luaegis.net/assets/<section_uuid>/executors/<file_uuid>.png" \
  | grep -iE '^(HTTP|content-type|cache-control|access-control|cf-cache-status)'
# → 200 + content-type: image/png
```

### 6. Set env + REBUILD (bukan cuma restart)
Di `.env` prod (`/srv/lua-aegis/...`):
```
NEXT_PUBLIC_ASSETS_URL=https://assets.luaegis.net
```
Rebuild (NEXT_PUBLIC di-inline pas build):
```bash
sudo -u luaaegis -H bash -lc "cd /srv/lua-aegis/lua-aegis && npm run build && pm2 restart <app>"
```

### 7. Verify end-to-end
```bash
curl -s "https://ads.luaegis.net/<page>" | grep -oE 'assets\.luaegis\.net/_cdn/assets[^"]*' | head -3
```
Buka browser (adblock ON) → gambar muncul; DevTools Network → `content-type: image/avif`, byte turun; load ke-2 → `cf-cache-status: HIT`, lebih cepet.

## Rollback
Set `NEXT_PUBLIC_ASSETS_URL=https://luaegis.net`, rebuild, restart → alias UUID tetap jalan tapi request balik ke app host. Server block `cdn.*` boleh ditinggal (no-op). Balik ke path asli tanpa UUID butuh revert code helper/rewrite.
