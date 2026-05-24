# Deploy: `docs.luaegis.net` + `sdk.luaegis.net`

Internal deploy checklist for the new docs + sdk subdomains. Not user-facing.

## 1. Cloudflare DNS

Find the CF token (you mentioned it's in your `.env` folder as something like `cfapikey` — paste it in). The zone id for `luaegis.net` can be pulled from the CF dashboard once.

```bash
# from anywhere with curl + the token

CF_TOKEN=your_token_here
CF_ZONE=$(curl -sX GET "https://api.cloudflare.com/client/v4/zones?name=luaegis.net" \
  -H "Authorization: Bearer ${CF_TOKEN}" | jq -r '.result[0].id')
VPS_IP=187.77.153.16

for SUB in docs sdk; do
  echo "creating ${SUB}.luaegis.net ..."
  curl -sX POST "https://api.cloudflare.com/client/v4/zones/${CF_ZONE}/dns_records" \
    -H "Authorization: Bearer ${CF_TOKEN}" \
    -H "Content-Type: application/json" \
    -d "{\"type\":\"A\",\"name\":\"${SUB}\",\"content\":\"${VPS_IP}\",\"ttl\":1,\"proxied\":true}" \
  | jq '.success, .errors'
done
```

Verify:

```bash
dig +short docs.luaegis.net   # → CF anycast IPs
dig +short sdk.luaegis.net    # → CF anycast IPs
```

## 2. VPS env vars

SSH and append the two new URLs:

```bash
ssh -i ~/.ssh/id_ed25519_hostinger root@187.77.153.16
cd /srv/lua-aegis/lua-aegis

# append (idempotent)
grep -q NEXT_PUBLIC_DOCS_URL .env.production || echo 'NEXT_PUBLIC_DOCS_URL=https://docs.luaegis.net' >> .env.production
grep -q NEXT_PUBLIC_SDK_URL  .env.production || echo 'NEXT_PUBLIC_SDK_URL=https://sdk.luaegis.net'  >> .env.production
```

## 3. Nginx server blocks

Add to `/etc/nginx/sites-available/lua-aegis`:

```nginx
# - docs.luaegis.net - \\
server {
  listen 443 ssl http2;
  server_name docs.luaegis.net;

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

# - sdk.luaegis.net - \\
server {
  listen 443 ssl http2;
  server_name sdk.luaegis.net;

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

(If your existing config has a `lua-aegis-proxy.conf` snippet, swap the inline `location /` blocks for `include /etc/nginx/snippets/lua-aegis-proxy.conf;` to keep them DRY.)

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
curl -sI https://docs.luaegis.net/docs                # → 200
curl -sI https://docs.luaegis.net/dashboard           # → 404 (path doesn't belong on docs host)
curl -sI https://luaegis.net/docs/get-started         # → 301 to docs.luaegis.net
curl -sI https://sdk.luaegis.net/dashboard            # → 404
curl -s   https://sdk.luaegis.net/sdk/keycheck \
  -H 'Content-Type: application/json' \
  -d '{"project":"00000000-0000-0000-0000-000000000000","key":"abc12345"}'
# → { "success": true, "data": { "valid": false, "reason": "not_found" }, "requestid": "..." }
```

If `sub_filter /_next/` → `/_s/` is active on the other server blocks (Next stealth hiding per memory), copy that block into the docs + sdk server blocks too.
