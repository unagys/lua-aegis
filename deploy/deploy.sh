#!/usr/bin/env bash
# - smart verified deploy. detects which package changed via git diff, only rebuilds what's needed. - \\
# - needed. e.g. user bot change → skip website + admin bot build entirely.                         - \\
set -euo pipefail

APP_DIR="${APP_DIR:-/srv/lua-aegis}"
cd "$APP_DIR"

# - prevent GitHub Actions cleanup from killing PM2 children after restart. - \\
unset RUNNER_TRACKING_ID

rollback_web_build() {
  local reason="$1"
  local rollback_deployment_id=''
  echo "[ - DEPLOY - ] ${reason} — rolling back the website build"
  pm2 stop lua-aegis-web >/dev/null 2>&1 || true
  (
    cd "$APP_DIR/lua-aegis"
    if [ ! -d .next.old ]; then
      echo "[ - DEPLOY - ] rollback failed — .next.old is missing"
      exit 1
    fi
    rm -rf .next.failed
    if [ -d .next ]; then mv .next .next.failed; fi
    mv .next.old .next
  )
  if rollback_deployment_id=$(cd "$APP_DIR/lua-aegis" && ./node_modules/.bin/tsx scripts/assert_next_build_integrity.ts .next --deployment-id-only); then
    export NEXT_DEPLOYMENT_ID="$rollback_deployment_id"
    echo "[ - DEPLOY - ] rollback runtime deployment pinned to ${rollback_deployment_id}"
  else
    echo "[ - DEPLOY - ] rollback deployment ID could not be derived — preserving the previous PM2 environment"
  fi
  pm2 restart lua-aegis-web --update-env
  exit 1
}

# - capture current HEAD before pulling so we can diff against it after reset.                      - \\
PREV_HEAD=$(git rev-parse HEAD)

echo "[ - DEPLOY - ] fetching latest main"
git fetch --prune origin
git reset --hard origin/main

NEW_HEAD=$(git rev-parse HEAD)

# - detect which packages have changes between old and new HEAD.                                    - \\
# - deploy/workflow changes → rebuild everything (deploy plumbing might affect runtime).            - \\
CHANGED=$(git diff --name-only "$PREV_HEAD" "$NEW_HEAD")

HAS_WEB=$(echo "$CHANGED" | grep -c '^lua-aegis/' || true)
HAS_BOT=$(echo "$CHANGED" | grep -c '^lua-aegis-bot/' || true)
HAS_UBOT=$(echo "$CHANGED" | grep -c '^lua-aegis-user-bot/' || true)
HAS_DEPLOY=$(echo "$CHANGED" | grep -cE '^(deploy/|\.github/workflows/deploy\.yml$)' || true)
HAS_ROOT=$(echo "$CHANGED" | grep -cE '^(package\.json|\.env|ecosystem\.config)' || true)

# - Luraph rebuilds are explicit-only because they affect every loader customer and use paid quota. - \\
# - A normal deploy always reuses the reviewed committed artifact, even when the readable template   - \\
# - changed in a broad release. FORCE_LOADER_REBUILD=1 is reserved for a separately approved run.    - \\
LOADER_TEMPLATE_CHANGED=$(echo "$CHANGED" | grep -c '^lua-aegis/core/loader/loader\.template\.lua$' || true)
HAS_LOADER_TPL=0
HAS_RELEASE_MIGRATIONS=$(echo "$CHANGED" | grep -cE '^lua-aegis/core/database/migrations/(130_store_banner|131_invite_reversal|132_loader_debug_perf_split|133_affiliate_program|134_affiliate_fk_indexes|135_atomic_payment_refund|136_affiliate_absolute_payment_limit)\.sql$' || true)
HAS_RELEASE_SCHEMA_MIGRATIONS=$(echo "$CHANGED" | grep -cE '^lua-aegis/core/database/migrations/(142_invite_cash_currency|143_auth_nonce_uses|144_session_terminal_receipts|145_v9_active_session_policy_v2|146_session_terminal_receipts_purge_cron|147_a7mc_external_auth)\.sql$' || true)

if [ "$LOADER_TEMPLATE_CHANGED" -gt 0 ]; then
  echo "[ - DEPLOY - ] loader.template.lua changed → automatic Luraph rebuild remains disabled"
fi

# - deploy/workflow or root config changed → rebuild all to be safe.                               - \\
if [ "$HAS_DEPLOY" -gt 0 ] || [ "$HAS_ROOT" -gt 0 ]; then
  echo "[ - DEPLOY - ] deploy/workflow or root config changed → rebuilding ALL packages"
  HAS_WEB=1; HAS_BOT=1; HAS_UBOT=1
fi

if [ "${FORCE_WEB_REBUILD:-0}" = "1" ]; then
  echo "[ - DEPLOY - ] FORCE_WEB_REBUILD=1 → rebuilding the website"
  HAS_WEB=1
fi

# - explicit override wins. - \\
if [ "${FORCE_LOADER_REBUILD:-0}" = "1" ]; then
  echo "[ - DEPLOY - ] FORCE_LOADER_REBUILD=1 — re-obfuscating loader regardless of diff"
  HAS_LOADER_TPL=1
fi

# - fallback: if nothing matched (e.g. CLAUDE.md only), skip all builds.                           - \\
if [ "$HAS_WEB" -eq 0 ] && [ "$HAS_BOT" -eq 0 ] && [ "$HAS_UBOT" -eq 0 ]; then
  echo "[ - DEPLOY - ] no package changes detected — skipping builds"
fi

# - Apply forward-compatible schema before any process can start serving the new release. - \\
if [ "$HAS_RELEASE_MIGRATIONS" -gt 0 ]; then
  echo "[ - DEPLOY - ] applying 2026-08-01 additive release migrations"
  ( cd lua-aegis && node scripts/db_migrate_release_20260801.js )
fi

if [ "$HAS_RELEASE_SCHEMA_MIGRATIONS" -gt 0 ]; then
  echo "[ - DEPLOY - ] release schema changed → enforcing the read-only production ledger gate"
fi
( cd lua-aegis && node scripts/db_migrate_release_schema_20260813.mjs --check )

# !!! VERIFIED WEBSITE BUILD + SHORT PROMOTION RESTART !!! \\
if [ "$HAS_WEB" -gt 0 ]; then
  echo "[ - DEPLOY - ] building lua-aegis (website) → .next.new"
  # - Next.js auto-appends both .next/types/**/*.ts AND .next.new/types/**/*.ts to tsconfig.json     - \\
  # - over time (one per dist dir it's seen). when a route is deleted between deploys, the previous  - \\
  # - build's .next/types/validator.ts still references the now-removed page file → TS2307 during    - \\
  # - this build's type check. clean the typed-route artifacts from BOTH dist dirs before build so    - \\
  # - the new validator.ts (regenerated under .next.new/types/) is the only one tsc reads.            - \\
  (
    cd lua-aegis
    # - npm ci WIPES node_modules first, then reinstalls. while it's running, the live pm2 process    - \\
    # - keeps serving requests — but any code path that lazy-loads a Next internal (image-optimizer's - \\
    # - require('./serve-static'), webpack/runtime helpers, etc.) hits MODULE_NOT_FOUND and 500s for  - \\
    # - the ~30s window. on 2026-05-26 this manifested as `/_s/image` returning 500 to users every    - \\
    # - CI deploy. guard: only `npm ci` when package.json or package-lock.json actually changed in     - \\
    # - this commit range; otherwise reuse the existing node_modules (which is the steady state we     - \\
    # - want anyway — npm ci buys nothing if no deps moved).                                            - \\
    PKG_CHANGED=$(echo "$CHANGED" | grep -cE '^lua-aegis/(package\.json|package-lock\.json)$' || true)
    if [ "$PKG_CHANGED" -gt 0 ] || [ ! -d node_modules ]; then
      echo "[ - DEPLOY - ] package files changed or node_modules missing → npm ci"
      npm ci
    else
      echo "[ - DEPLOY - ] package files unchanged → reusing node_modules (avoids /_s/image 500 window)"
    fi
    rm -rf .next.new .next/types .next/dev
    if [ "$HAS_LOADER_TPL" -gt 0 ]; then
      echo "[ - DEPLOY - ] loader.template.lua changed → re-obfuscating loader"
      NODE_ENV=production npm run build-loader
    else
      echo "[ - DEPLOY - ] loader.template.lua unchanged → reusing committed loader.obfuscated.luau"
    fi
    NEXT_DIST_DIR=.next.new NODE_ENV=production npm run build
    npm run build-integrity -- .next.new
    EXPECTED_DEPLOYMENT_ID=$(./node_modules/.bin/tsx scripts/assert_next_build_integrity.ts .next.new --deployment-id-only)
    if [ -z "$EXPECTED_DEPLOYMENT_ID" ]; then
      echo "[ - DEPLOY - ] candidate deployment ID is empty"
      exit 1
    fi
    printf '%s' "$EXPECTED_DEPLOYMENT_ID" > .next.new/DEPLOYMENT_ID
  )

  # - The running Next.js process retains server modules from the old build but resolves lazy chunks - \
  # - through the mutable .next path. Swapping that path before PM2 stops the old process creates one - \
  # - HTML document with two deployment IDs and React never hydrates. A short restart window is safer. - \
  echo "[ - DEPLOY - ] stopping lua-aegis-web before the build swap"
  pm2 stop lua-aegis-web
  echo "[ - DEPLOY - ] swapping .next.old ← .next ← .next.new"
  if ! ( cd lua-aegis \
      && rm -rf .next.old \
      && mv .next .next.old \
      && mv .next.new .next ); then
    echo "[ - DEPLOY - ] build swap failed — restoring the previous web process"
    ( cd lua-aegis && if [ ! -d .next ] && [ -d .next.old ]; then mv .next.old .next; fi )
    pm2 restart lua-aegis-web --update-env
    exit 1
  fi

  echo "[ - DEPLOY - ] starting lua-aegis-web on the promoted build"
  EXPECTED_DEPLOYMENT_ID=$(cat lua-aegis/.next/DEPLOYMENT_ID)
  export NEXT_DEPLOYMENT_ID="$EXPECTED_DEPLOYMENT_ID"
  if ! pm2 restart lua-aegis-web --update-env; then
    rollback_web_build "promoted build failed to start"
  fi

  WEB_HEALTHY=0
  for i in $(seq 1 20); do
    if curl -fsS --max-time 10 http://127.0.0.1:3001/system/health >/dev/null; then
      WEB_HEALTHY=1
      break
    fi
    echo "[ - DEPLOY - ] web health attempt ${i} failed — retrying in 3s"
    sleep 3
  done
  if [ "$WEB_HEALTHY" -ne 1 ]; then
    rollback_web_build "promoted build failed its local health check"
  fi

  if ! RUNTIME_HTML=$(curl -fsS --max-time 15 -H 'Host: luaegis.net' http://127.0.0.1:3001/); then
    rollback_web_build "promoted runtime homepage request failed"
  fi
  RUNTIME_DEPLOYMENT_IDS=$(printf '%s' "$RUNTIME_HTML" | grep -oE 'dpl=[A-Za-z0-9._-]+' | cut -d= -f2 | sort -u || true)
  RUNTIME_HAS_EXPECTED=0
  RUNTIME_UNEXPECTED_IDS=''
  while IFS= read -r RUNTIME_DEPLOYMENT_ID; do
    if [ -z "$RUNTIME_DEPLOYMENT_ID" ]; then continue; fi
    if [ "$RUNTIME_DEPLOYMENT_ID" = "$EXPECTED_DEPLOYMENT_ID" ]; then
      RUNTIME_HAS_EXPECTED=1
      continue
    fi
    case "$EXPECTED_DEPLOYMENT_ID" in
      "$RUNTIME_DEPLOYMENT_ID"*) ;;
      *) RUNTIME_UNEXPECTED_IDS="${RUNTIME_UNEXPECTED_IDS}${RUNTIME_UNEXPECTED_IDS:+, }${RUNTIME_DEPLOYMENT_ID}" ;;
    esac
  done <<< "$RUNTIME_DEPLOYMENT_IDS"
  if [ "$RUNTIME_HAS_EXPECTED" -ne 1 ] || [ -n "$RUNTIME_UNEXPECTED_IDS" ]; then
    rollback_web_build "promoted runtime expected ${EXPECTED_DEPLOYMENT_ID}, unexpected IDs: ${RUNTIME_UNEXPECTED_IDS:-none}"
  fi
  echo "[ - DEPLOY - ] runtime deployment integrity OK (${EXPECTED_DEPLOYMENT_ID})"
  WEB_RESTARTED=1

  # - cloudflare cache purge: ONLY the loader bootstrap modules are edge-cached (s-maxage=3600 per - \\
  # - middleware.ts). everything else on the site is no-store. without purge, executors keep       - \\
  # - downloading the OLD obfuscated loader for up to 1 hour after a deploy — which made the         - \\
  # - "still freezes after revert" bug stick around. Next.js static assets use hash-based file       - \\
  # - names so they cache-bust naturally — no purge needed there.                                    - \\
  # -                                                                                                  - \\
  # - needs:                                                                                            - \\
  # -   CF_API_TOKEN  → CF dashboard → My Profile → API Tokens → "Zone:Cache Purge" scoped to luaegis.net - \\
  # -   CF_ZONE_ID    → CF dashboard → zone overview → API tab → Zone ID                                  - \\
  # -                                                                                                      - \\
  # - fail-soft: missing env or curl error logs a warning but doesn't fail the deploy. cache will         - \\
  # - eventually expire on its own.                                                                       - \\
  if [ -n "${CF_API_TOKEN:-}" ] && [ -n "${CF_ZONE_ID:-}" ]; then
    echo "[ - DEPLOY - ] purging Cloudflare cache for loader bootstrap"
    curl -fsS -X POST "https://api.cloudflare.com/client/v4/zones/${CF_ZONE_ID}/purge_cache" \
      -H "Authorization: Bearer ${CF_API_TOKEN}" \
      -H "Content-Type: application/json" \
      -d '{"files":["https://loader.luaegis.net/scripts/v4/req/luaegisinit.luau","https://loader.luaegis.net/scripts/v4/req/_ui.message.luau"]}' \
      > /dev/null 2>&1 \
      && echo "[ - DEPLOY - ]   CF purge OK" \
      || echo "[ - DEPLOY - ]   WARN: CF purge failed (non-blocking; cache will expire on its own)"
  else
    echo "[ - DEPLOY - ]   WARN: CF_API_TOKEN or CF_ZONE_ID not set — skipping CF cache purge"
  fi
else
  echo "[ - DEPLOY - ] skipping lua-aegis (website) — no changes"
fi

# !!! ADMIN BOT BUILD !!! \\
if [ "$HAS_BOT" -gt 0 ]; then
  echo "[ - DEPLOY - ] building lua-aegis-bot"
  ( cd lua-aegis-bot && npm ci && npm run build )
else
  echo "[ - DEPLOY - ] skipping lua-aegis-bot — no changes"
fi

# !!! USER BOT BUILD !!! \\
if [ "$HAS_UBOT" -gt 0 ]; then
  echo "[ - DEPLOY - ] building lua-aegis-user-bot"
  ( cd lua-aegis-user-bot && npm ci && npm run build )
else
  echo "[ - DEPLOY - ] skipping lua-aegis-user-bot — no changes"
fi

# - restart only the services that were rebuilt.                                                    - \\
RELOADED=0
if [ "$HAS_WEB" -gt 0 ] && [ "${WEB_RESTARTED:-0}" -eq 0 ]; then
  echo "[ - DEPLOY - ] restarting lua-aegis-web"
  pm2 restart lua-aegis-web --update-env
  RELOADED=1
elif [ "$HAS_WEB" -gt 0 ]; then
  echo "[ - DEPLOY - ] lua-aegis-web already restarted on the promoted build"
  RELOADED=1
fi
if [ "$HAS_BOT" -gt 0 ]; then
  echo "[ - DEPLOY - ] reloading lua-aegis-bot"
  pm2 reload lua-aegis-bot --update-env
  RELOADED=1
fi
if [ "$HAS_UBOT" -gt 0 ]; then
  echo "[ - DEPLOY - ] reloading lua-aegis-user-bot"
  pm2 reload lua-aegis-user-bot --update-env
  RELOADED=1
fi

if [ "$RELOADED" -gt 0 ]; then
  pm2 save
fi

echo "[ - DEPLOY - ] done — rebuilt: web=$HAS_WEB bot=$HAS_BOT ubot=$HAS_UBOT"
