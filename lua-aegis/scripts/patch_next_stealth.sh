#!/bin/bash
# - stealth: replace /_next/ → /_s/ in Next.js dist files so the framework emits /_s/ URLs.        - \\
# - OPT-IN ONLY (STEALTH_PATCH_DIST=1). default = skip. blindly sed-ing ALL of next/dist also        - \\
# - patches the internal request routers (router-server.js, filesystem.js) — on Next 16.3+ Turbopack - \\
# - that breaks static serving: the dev file router then only answers /_s/static while the dev        - \\
# - rewrite redirects those to the now-dead /_next/static handler → every chunk 404s. prod stealth    - \\
# - is already handled by patch_build_stealth.sh (build output) + the nginx /_s/ → /_next/ bridge,     - \\
# - so this dist patch is redundant there and harmful locally. leave it off unless you know you need it. - \\
set -euo pipefail

if [ "${STEALTH_PATCH_DIST:-0}" != "1" ]; then
  echo "[ - STEALTH - ] dist patch skipped (set STEALTH_PATCH_DIST=1 to force — breaks next dev on 16.3+)"
  exit 0
fi

TARGET="node_modules/next/dist"
if [ ! -d "$TARGET" ]; then
  echo "[ - STEALTH - ] skipped (next/dist not found — probably dev install)"
  exit 0
fi

COUNT=$(find "$TARGET" -type f -name '*.js' ! -name '*.map' | wc -l)
find "$TARGET" -type f -name '*.js' ! -name '*.map' -exec sed -i.bak 's|/_next/|/_s/|g' {} +
find "$TARGET" -type f -name '*.bak' -delete
echo "[ - STEALTH - ] patched /_next/ → /_s/ in $COUNT dist files"
