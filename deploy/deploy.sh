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
echo "[ - DEPLOY - ] building lua-aegis (website)"
( cd lua-aegis \
    && npm ci \
    && NODE_ENV=production npm run build-loader \
    && NODE_ENV=production npm run build )

echo "[ - DEPLOY - ] building lua-aegis-bot"
( cd lua-aegis-bot && npm ci && npm run build )

echo "[ - DEPLOY - ] building lua-aegis-user-bot"
( cd lua-aegis-user-bot && npm ci && npm run build )

echo "[ - DEPLOY - ] reloading PM2 (zero-downtime)"
pm2 reload ecosystem.config.js --update-env
pm2 save

echo "[ - DEPLOY - ] done"
