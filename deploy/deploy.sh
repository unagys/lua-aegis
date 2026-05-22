#!/usr/bin/env bash
# - on-VPS deploy script. pulls latest main, installs, builds all 3 apps, reloads PM2.               - \\
# - invoked by the GitHub Action over SSH, or run manually:  bash deploy/deploy.sh                   - \\
# - assumes the repo is cloned at $APP_DIR and each app already has its prod .env in place.           - \\
set -euo pipefail

APP_DIR="${APP_DIR:-/srv/lua-aegis}"
cd "$APP_DIR"

echo "[ - DEPLOY - ] fetching latest main"
git fetch --prune origin
git reset --hard origin/main

# - website: full install (build needs devDeps; start:ws needs tsx at runtime) - \\
# - NODE_ENV=production forces the loader-safe guard (prebuild) into STRICT mode — fails the   - \\
# - build on dev_mode=true / weak fallback secrets instead of just warning.                     - \\
# - build-loader regenerates core/loader/loader.obfuscated.luau from the VPS prod .env          - \\
# - (NEXT_PUBLIC_APP_URL + BOOTSTRAP_SECRET + LURAPH_API_KEY/LURAPH_ENABLED), so the served      - \\
# - loader always carries the prod base_url + current template — never a stale dev-built copy.   - \\
# - stop the web server BEFORE building. rebuilding .next/ in-place while pm2 serves causes        - \\
# - transient 500s (SSR chunks deleted mid-build → ChunkLoadError) and client-side blackscreen    - \\
# - (browser-cached 404 for chunks that didn't exist yet during rebuild). stopping first trades    - \\
# - ~60s of explicit 502 from nginx (origin down) for zero 500s/blackscreens. users see a clean    - \\
# - "site is temporarily unavailable" from CF/nginx instead of a broken React shell.                - \\
# - bots stay up — their builds don't share the .next/ directory.                                   - \\
echo "[ - DEPLOY - ] stopping lua-aegis-web for clean rebuild"
pm2 stop lua-aegis-web || true

echo "[ - DEPLOY - ] building lua-aegis (website)"
( cd lua-aegis \
    && npm ci \
    && NODE_ENV=production npm run build-loader \
    && NODE_ENV=production npm run build )

echo "[ - DEPLOY - ] building lua-aegis-bot"
( cd lua-aegis-bot && npm ci && npm run build )

echo "[ - DEPLOY - ] building lua-aegis-user-bot"
( cd lua-aegis-user-bot && npm ci && npm run build )

echo "[ - DEPLOY - ] starting PM2"
pm2 reload ecosystem.config.js --update-env
pm2 save

echo "[ - DEPLOY - ] done"
