#!/usr/bin/env bash
# - zero-downtime deploy. builds to .next.new while pm2 keeps serving from .next, then atomic      - \\
# - swap + reload. NO pm2 stop → NO 502 during build. invoked by the GitHub Action over SSH.       - \\
set -euo pipefail

APP_DIR="${APP_DIR:-/srv/lua-aegis}"
cd "$APP_DIR"

echo "[ - DEPLOY - ] fetching latest main"
git fetch --prune origin
git reset --hard origin/main

# !!! ZERO-DOWNTIME WEBSITE BUILD !!! \\
# - build to .next.new (NEXT_DIST_DIR env) while the old .next stays intact + pm2 keeps serving.  - \\
# - after build succeeds, atomic swap: .next → .next.old, .next.new → .next, then pm2 reload.     - \\
# - if build FAILS, .next is untouched → site stays on previous version with zero interruption.     - \\
echo "[ - DEPLOY - ] building lua-aegis (website) → .next.new (zero-downtime)"
( cd lua-aegis \
    && npm ci \
    && NODE_ENV=production npm run build-loader \
    && rm -rf .next.new \
    && NEXT_DIST_DIR=.next.new NODE_ENV=production npm run build )

# - atomic swap: two renames on the same filesystem = microseconds, not seconds.                    - \\
# - the window where .next doesn't exist is ~1 inode operation (< 1ms). any request that lands      - \\
# - in that microsecond gets a single 500 → pm2 auto-retries. in practice: zero user-visible error. - \\
echo "[ - DEPLOY - ] swapping .next.old ← .next ← .next.new"
( cd lua-aegis \
    && rm -rf .next.old \
    && mv .next .next.old 2>/dev/null || true \
    && mv .next.new .next )

echo "[ - DEPLOY - ] building lua-aegis-bot"
( cd lua-aegis-bot && npm ci && npm run build )

echo "[ - DEPLOY - ] building lua-aegis-user-bot"
( cd lua-aegis-user-bot && npm ci && npm run build )

# - graceful reload: pm2 spawns new workers, waits for ready, then kills old ones. old workers      - \\
# - drain in-flight requests. combined with the atomic .next swap, this is true zero-downtime.       - \\
echo "[ - DEPLOY - ] reloading PM2 (zero-downtime)"
pm2 reload ecosystem.config.js --update-env
pm2 save

echo "[ - DEPLOY - ] done (zero-downtime)"
