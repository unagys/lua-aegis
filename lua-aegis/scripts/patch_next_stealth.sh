#!/bin/bash
# - stealth: replace /_next/ → /_s/ in ALL Next.js dist files so the framework generates         - \\
# - /_s/ URLs natively. runs as postinstall after npm ci. no runtime overhead — patch at           - \\
# - install time, not request time. nginx /_s/ location rewrites back to /_next/ for serving.     - \\
set -euo pipefail

TARGET="node_modules/next/dist"
if [ ! -d "$TARGET" ]; then
  echo "[ - STEALTH - ] skipped (next/dist not found — probably dev install)"
  exit 0
fi

COUNT=$(find "$TARGET" -type f -name '*.js' ! -name '*.map' | wc -l)
find "$TARGET" -type f -name '*.js' ! -name '*.map' -exec sed -i.bak 's|/_next/|/_s/|g' {} +
find "$TARGET" -type f -name '*.bak' -delete
echo "[ - STEALTH - ] patched /_next/ → /_s/ in $COUNT dist files"
