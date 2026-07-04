# assets.luaegis.net — neutral image host (anti-adblock + edge cache)

## Kenapa

`next/image` optimizer di-serve dari `/_s/image` (stealth-rename dari `/_next/image`), masih same-origin di `ads.luaegis.net`. Dua masalah:

1. **Adblock** — hostname `ads.*` ke-match filter list → gambar kena `(blocked:other)`, gak muncul.
2. **Lambat** — tiap request nembak optimizer di VPS (1 box Hostinger), gak ada edge cache.

Fix: serve gambar dari subdomain **netral** `assets.luaegis.net` lewat path `/_cdn/assets` (keliatan CDN biasa, bukan pola `_next`/`image?`), lalu di-cache di **edge Cloudflare** deket user.

> Ini pelengkap `static-subdomain-deploy.md` (JS/CSS/font → `static.luaegis.net`). Bedanya: static pakai `assetPrefix`; gambar pakai `images.path` karena optimizer URL gak kena `assetPrefix`.

## Dua jenis gambar, DUA jalur berbeda

Ada 2 cara gambar dirender di repo ini — masing-masing butuh jalur beda buat sampe ke `assets.luaegis.net`:

### 1. Lewat `next/image` (dioptimasi)
Optimizer bawaan tetap dipakai. URL final:
```
https://assets.luaegis.net/_cdn/assets?url=<gambar>&w=<lebar>&q=<kualitas>
```
`/_cdn/assets` = gerbang; gambar asli di query `?url=`. BUKAN path-style `/_cdn/assets/foto.png` (itu butuh matiin optimizer = lebih lambat).

### 2. Raw `<img>` ke file statis di `public/assets/*` (TIDAK dioptimasi)
Beberapa komponen (mis. `components/marketing/analytics_section.tsx` — logo "Top Executors/Games/Regions") render `<img src="/assets/marketing/...">` langsung, BUKAN lewat `<Image>`. `images.path` next.config **gak ngaruh ke ini** — itu cuma prefix URL yang di-emit OPTIMIZER, bukan file `public/` yang di-request langsung.

Fix-nya: helper client-safe `lib/marketing_asset_url.ts` (`marketing_asset_url(path)`) yang prefix path itu manual dengan `NEXT_PUBLIC_ASSETS_URL` kalau di-set:
```
https://assets.luaegis.net/assets/marketing/executors/codex.png
```
Path APA ADANYA (gak ada rewrite, gak lewat optimizer) — nginx-nya passthrough polos.

> Kalau ada komponen LAIN yang render `<img src="/assets/...">` langsung, bungkus src-nya pake `marketing_asset_url()` juga biar konsisten. Belum semua tempat disapu — cek `grep -rn "'/assets/" lib/ components/` kalau nambah section baru.

## Code (sudah di repo, INERT sampai env di-set)

- `lib/env.ts` → `assets_url: optional_env('NEXT_PUBLIC_ASSETS_URL', '')`
- `next.config.ts` → `images.path` (cuma kalau `NEXT_PUBLIC_ASSETS_URL` di-set) + `formats: ['image/avif','image/webp']` + `minimumCacheTTL: 2678400` (dua ini SELALU aktif — perf global, dev & prod)
- `middleware.ts` CSP → `assets_url` origin ditambah ke `img-src` (nutupin dua-duanya: optimizer + raw img)
- `lib/marketing_asset_url.ts` (baru) → prefix helper buat raw `<img>` ke `public/assets/*`, dipake di `analytics_section.tsx`

Env kosong = perilaku lama (same-origin, dua-duanya). Optimasi (AVIF + TTL 31 hari) tetap kepasang buat jalur `next/image` walau env kosong.

## Urutan deploy (PENTING — jangan kebalik)

`images.path` + `NEXT_PUBLIC_*` itu **build-time**. Env di-set tapi host belum live → gambar 404. Jadi:

### 1. DNS (Cloudflare)
A record `assets` → `187.77.153.16`, **proxied** (orange cloud — wajib biar edge cache jalan).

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
    # - gak ada rewrite. lihat lib/marketing_asset_url.ts (prefix helper client-side).                  - \\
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

# raw static (contoh: codex.png)
curl -sI "https://assets.luaegis.net/assets/marketing/executors/codex.png" \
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
Hapus/`""`-kan `NEXT_PUBLIC_ASSETS_URL`, rebuild, restart → balik same-origin. Server block `assets.*` boleh ditinggal (no-op). Optimasi AVIF + TTL tetap kepasang (independen dari host).
