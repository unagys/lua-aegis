# Deploy: `redirect.luaegis.net`

Internal deploy checklist for the new redirect/short-link subdomain. Not user-facing.

Purpose: one canonical place to host vanity short links (e.g. `/discord`) so the destination invite can rotate without touching the app, the docs, the bots, or pasted links in the wild.

## 1. Cloudflare DNS

Find the CF token (you mentioned it's in your `.env` folder as something like `cfapikey` — paste it in). The zone id for `luaegis.net` can be pulled from the CF dashboard once.

```bash
# from anywhere with curl + the token

CF_TOKEN=your_token_here
CF_ZONE=$(curl -sX GET "https://api.cloudflare.com/client/v4/zones?name=luaegis.net" \
  -H "Authorization: Bearer ${CF_TOKEN}" | jq -r '.result[0].id')
VPS_IP=187.77.153.16

echo "creating redirect.luaegis.net ..."
curl -sX POST "https://api.cloudflare.com/client/v4/zones/${CF_ZONE}/dns_records" \
  -H "Authorization: Bearer ${CF_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{\"type\":\"A\",\"name\":\"redirect\",\"content\":\"${VPS_IP}\",\"ttl\":1,\"proxied\":true}" \
| jq '.success, .errors'
```

Verify:

```bash
dig +short redirect.luaegis.net   # → CF anycast IPs
```

## 2. VPS env var

SSH and append the new URL:

```bash
ssh -i ~/.ssh/id_ed25519_hostinger root@187.77.153.16
cd /srv/lua-aegis/lua-aegis

# append (idempotent)
grep -q NEXT_PUBLIC_REDIRECT_URL .env.production || echo 'NEXT_PUBLIC_REDIRECT_URL=https://redirect.luaegis.net' >> .env.production
```

## 3. Nginx server block

Add to `/etc/nginx/sites-available/lua-aegis`:

```nginx
# - redirect.luaegis.net — vanity short links (/discord etc) - \\
server {
  listen 443 ssl http2;
  server_name redirect.luaegis.net;

  ssl_certificate     /etc/ssl/cloudflare/origin.pem;
  ssl_certificate_key /etc/ssl/cloudflare/origin.key;

  location / {
    proxy_pass         http://127.0.0.1:3001;
    proxy_http_version 1.1;
    proxy_set_header   Host              $host;
    proxy_set_header   X-Real-IP         $remote_addr;
    proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header   X-Forwarded-Proto $scheme;
    proxy_set_header   X-Forwarded-Host  $host;
    proxy_read_timeout 60s;
  }
}
```

(If your existing config uses a `lua-aegis-proxy.conf` snippet, swap the inline `location /` for `include /etc/nginx/snippets/lua-aegis-proxy.conf;` to keep things DRY.)

Reload:

```bash
nginx -t && systemctl reload nginx
```

## 4. Rebuild + restart

`NEXT_PUBLIC_*` env is baked at build time, so you must rebuild:

```bash
cd /srv/lua-aegis/lua-aegis
pm2 stop lua-aegis-web
npm run build
pm2 restart lua-aegis-web
pm2 logs lua-aegis-web --lines 30
```

## 5. Smoke tests

```bash
# - /discord lands on the Discord invite (302). curl follows on -L; we just check the Location header. - \\
curl -sI https://redirect.luaegis.net/discord | grep -i '^location:'
#   → location: https://discord.gg/getsades

# - bare host → 308 to main marketing site - \\
curl -sI https://redirect.luaegis.net/ | grep -i '^location:'
#   → location: https://luaegis.net

# - paths NOT in __redirect_paths get 404 (host-path mismatch enforcement) - \\
curl -sI https://redirect.luaegis.net/dashboard
#   → HTTP/2 404

# - backward-compat: main subdomain still 301s /discord to the new host so old pasted links work - \\
curl -sI https://luaegis.net/discord | grep -iE '^(HTTP|location)'
#   → HTTP/2 301
#   → location: https://redirect.luaegis.net/discord
```

If `sub_filter /_next/` → `/_s/` is active on the other server blocks (Next stealth hiding), copy that block into the redirect server block too — though the redirect host never serves Next.js HTML, just route-handler responses, so the filter is a no-op there.

## 6. Adding more short links later

1. Add the new path to `__redirect_paths` in `lua-aegis/middleware.ts`.
2. Add the matching path to the middleware `__public_paths` list and to the route matcher config at the bottom of the same file.
3. Create `app/<path>/route.ts` with a `GET` that returns `NextResponse.redirect(<target>, 302)`.
4. Redeploy. No DNS or nginx change needed.
