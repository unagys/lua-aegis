#!/bin/bash
# - stealth post-build: patch /_next/ → /_s/ in the BUILD OUTPUT (.next/).                        - \\
# - Turbopack is a compiled binary that writes /_next/ into chunk references regardless of the     - \\
# - postinstall patch on node_modules. this second pass catches build output.                      - \\
# - only targets .js files (not binary, not .map). safe because /_next/ in build output is ALWAYS  - \\
# - a URL prefix, never a file system path (file system uses .next/ with a dot).                   - \\
set -euo pipefail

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
