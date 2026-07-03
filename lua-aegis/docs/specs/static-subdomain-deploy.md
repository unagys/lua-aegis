# static.luaegis.net — neutral asset host (anti-adblock)

## Kenapa

`ads.luaegis.net` ke-match filter list adblock (EasyList/uBO blokir hostname `ads.*`). Browser tetap load HTML (navigasi top-level gak diblok), tapi SEMUA sub-resource (`/_s/static/*` → JS/CSS/font) kena `(blocked:other)` → React gak hydrate, CSS gak kepasang → halaman cuma painting kosong.

Fix: serve aset statis dari subdomain **netral** `static.luaegis.net` (lewat Next `assetPrefix`). Hostname-nya gak ke-blok → JS/CSS/font jalan lagi. Dokumen + API tetap di `ads.luaegis.net`.

> Catatan: ini bikin halaman **render**. XHR app ke `ads.luaegis.net` (mis. `/api/v3/r/*`) MASIH diblok adblock — tapi itu malah bikin deteksi adblock in-app jalan (panel "Ad Block Detected"). Lihat bagian "Sisa" di bawah.

## Code (sudah di repo, INERT sampai env di-set)

- `lib/env.ts` → `static_url: optional_env('NEXT_PUBLIC_STATIC_URL', '')`
- `next.config.ts` → `assetPrefix` + `crossOrigin:'anonymous'` (cuma kalau `NEXT_PUBLIC_STATIC_URL` di-set)
- `middleware.ts` CSP → `static_url` origin ditambah ke `script-src` / `style-src` / `img-src` / `font-src` / `connect-src`

Kosong = perilaku lama (same-origin). Gak ada yang berubah sampai env-nya di-isi.

## Urutan deploy (PENTING — jangan kebalik)

`assetPrefix` + `NEXT_PUBLIC_*` itu **build-time**. Kalau env di-set tapi host belum live → SEMUA halaman 404 asetnya. Jadi:

### 1. DNS (Cloudflare)
A record `static` → `187.77.153.16`, **proxied** (orange cloud).

### 2. SSL
Origin cert wildcard `*.luaegis.net` di `/etc/ssl/cloudflare/origin.{pem,key}` harus cover `static.luaegis.net`. Cek SAN:
```bash
openssl x509 -in /etc/ssl/cloudflare/origin.pem -noout -text | grep -A1 'Subject Alternative Name'
# → harus ada *.luaegis.net
```

### 3. nginx — `/etc/nginx/sites-available/static.luaegis.net`
```nginx
server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name static.luaegis.net;

    ssl_certificate     /etc/ssl/cloudflare/origin.pem;
    ssl_certificate_key /etc/ssl/cloudflare/origin.key;

    # - cuma aset statis Next (stealth-renamed /_s/static/*). sisanya 404. - \\
    location /_s/static/ {
        # - CORS: JS/CSS cross-origin jalan tanpa ini, tapi @font-face WAJIB ACAO. - \\
        add_header Access-Control-Allow-Origin   "*"            always;
        add_header Cross-Origin-Resource-Policy  "cross-origin" always;

        # - /_s/ → /_next/ (sama kayak server block lain), proxy ke Next. Cache-Control - \\
        # - dibiarin lewat dari Next (next.config: max-age=3600 must-revalidate).        - \\
        rewrite ^/_s/(.*)$ /_next/$1 break;
        proxy_pass         http://127.0.0.1:3001;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
    }

    location / { return 404; }
}
```
```bash
ln -s /etc/nginx/sites-available/static.luaegis.net /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

### 4. Verify host SEBELUM flip env
Ambil satu nama chunk dari HTML live, lalu:
```bash
# - harus 200 + content-type js + ada Access-Control-Allow-Origin - \\
curl -sI "https://static.luaegis.net/_s/static/chunks/<CHUNK>.js" | grep -iE '^(HTTP|content-type|access-control|cache-control)'
```

### 5. Set env + REBUILD (bukan cuma restart)
Di `.env` prod (`/srv/lua-aegis/...`):
```
NEXT_PUBLIC_STATIC_URL=https://static.luaegis.net
```
Lalu rebuild (NEXT_PUBLIC di-inline pas build):
```bash
sudo -u luaaegis -H bash -lc "cd /srv/lua-aegis/lua-aegis && npm run build && pm2 restart <app>"
```
> `npm run build` jalanin stealth patch `/_next/`→`/_s/` juga, jadi URL aset jadi `https://static.luaegis.net/_s/static/...` otomatis.

### 6. Verify end-to-end
```bash
curl -s "https://ads.luaegis.net/ad-reward/<slug>" | grep -oE 'src="https://static.luaegis.net/_s/static[^"]*"' | head -3
```
Lalu buka di browser **dengan adblock ON** → halaman harus render (gak painting kosong lagi).

## Rollback
Hapus/`""`-kan `NEXT_PUBLIC_STATIC_URL`, rebuild, restart → balik same-origin. (Server block static.* boleh ditinggal, jadi no-op.)

## Sisa (follow-up, opsional)
- XHR app ke `ads.luaegis.net` masih diblok adblock. Reward ber-Turnstile (kayak `lockr-thanhub`) udah aman: Turnstile keblok → `set_adblock_detected` → panel "Ad Block Detected" (lihat `landing.client.tsx` onerror/timeout). Reward TANPA Turnstile bakal nampil "Network error", bukan panel adblock — fix bersihnya: deteksi adblock client-side pas mount (bait fetch) lalu nampilin panel tanpa nunggu API.
- ~~`/_s/image` (next/image optimizer) tetap di `ads.*` → gambar bisa keblok.~~ **SOLVED** — gambar udah pindah ke `assets.luaegis.net/_cdn/assets` (host netral + edge cache). Lihat `assets-subdomain-deploy.md`.
