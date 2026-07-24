#!/bin/bash
# - stealth post-build: patch /_next/ → /_s/ in the BUILD OUTPUT (.next/).                        - \\
# - Turbopack is a compiled binary that writes /_next/ into chunk references regardless of the     - \\
# - postinstall patch on node_modules. this second pass catches build output.                      - \\
# - only targets .js files (not binary, not .map). safe because /_next/ in build output is ALWAYS  - \\
# - a URL prefix, never a file system path (file system uses .next/ with a dot).                   - \\
# - OPT-IN ONLY (STEALTH_PATCH_BUILD=1). default = skip. with cacheComponents/PPR the prerendered   - \\
# - shell (.html/.rsc/.segments) + build-manifest.json are NOT .js so they keep /_next/ while the    - \\
# - patched client-reference-manifest.js emits /_s/ + crossorigin — mixed prefixes in one document    - \\
# - silently kill hydrateRoot under the strict-dynamic CSP (prod outage 2026-07-22). re-enabling       - \\
# - requires patching ALL emitters (json manifests + prerender output) and verifying hydration first.   - \\
set -euo pipefail

if [ "${STEALTH_PATCH_BUILD:-0}" != "1" ]; then
  echo "[ - STEALTH - ] post-build patch skipped (set STEALTH_PATCH_BUILD=1 to force — breaks PPR hydration, see 2026-07-22)"
  exit 0
fi

BUILD_DIR="${NEXT_DIST_DIR:-.next}"
if [ ! -d "$BUILD_DIR" ]; then
  echo "[ - STEALTH - ] build dir not found — skipping post-build patch"
  exit 0
fi

SERVER_COUNT=$(find "$BUILD_DIR/server" -type f -name '*.js' 2>/dev/null | wc -l)
STATIC_COUNT=$(find "$BUILD_DIR/static" -type f -name '*.js' 2>/dev/null | wc -l)

find "$BUILD_DIR/server" -type f -name '*.js' -exec sed -i 's|/_next/|/_s/|g' {} + 2>/dev/null || true
find "$BUILD_DIR/static" -type f -name '*.js' -exec sed -i 's|/_next/|/_s/|g' {} + 2>/dev/null || true

echo "[ - STEALTH - ] post-build patched /_next/ → /_s/ in $SERVER_COUNT server + $STATIC_COUNT static chunks"
