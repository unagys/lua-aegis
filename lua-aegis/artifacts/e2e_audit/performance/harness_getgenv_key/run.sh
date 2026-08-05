#!/usr/bin/env bash
# - loader_bench runner: embeds the loader template as a long-string (luau has no io), injects - \\
# - params, runs the harness, prints the result JSON. usage: run.sh <bytes> <scenario> [loader] - \\
set -euo pipefail

BYTES="${1:-120000}"
SCEN="${2:-clean}"
HERE="$(cd "$(dirname "$0")" && pwd)"
LOADER="${3:-$HERE/../../core/loader/loader.template.lua}"
LUAU="${LUAU_BIN:-/opt/homebrew/bin/luau}"
# - BENCH_KEYS_JSON points at the sidecar written by build_loader_bench_artifact.ts. required when - \\
# - running an already-substituted (obfuscated) artifact, ignored for the plain template.           - \\
KEYS="${BENCH_KEYS_JSON:-}"
# - when the measured loader is an obfuscated artifact, the oracle pass still needs a patchable plain - \\
# - source. defaults to the template it was built from.                                                - \\
ORACLE="${BENCH_ORACLE_SRC:-}"
if [ -n "$KEYS" ] && [ -z "$ORACLE" ]; then ORACLE="$HERE/../../core/loader/loader.template.lua"; fi

# pick a long-bracket level not present in the source
LEVEL="====="
for lv in "=====" "======" "=======" "========"; do
  if ! grep -q "]${lv}]" "$LOADER" && { [ -z "$ORACLE" ] || ! grep -q "]${lv}]" "$ORACLE"; }; then LEVEL="$lv"; break; fi
done

TMP="$(mktemp -d)"
OUT="$TMP/bench_run.luau"
{
  echo "local __SCR_BYTES=${BYTES}"
  echo "local __SCENARIO='${SCEN}'"
  echo "local __BENCH_DEBUG=${BENCH_DEBUG:-false}"
  if [ -n "$KEYS" ]; then
    python3 - "$KEYS" <<'PY'
import json, sys
k = json.load(open(sys.argv[1]))
print(f"local __BAKED_BS_HMAC='{k['bs_hmac_key']}'")
print(f"local __BAKED_BS_CIPHER='{k['bs_cipher_key']}'")
print(f"local __BAKED_BASE_URL='{k['base_url']}'")
print(f"local __BAKED_LOADER_VER={k['loader_version']}")
PY
  else
    echo "local __BAKED_BS_HMAC, __BAKED_BS_CIPHER, __BAKED_BASE_URL, __BAKED_LOADER_VER"
  fi
  if [ -n "$ORACLE" ]; then
    echo "local __ORACLE_SRC=[${LEVEL}["
    cat "$ORACLE"
    echo ""
    echo "]${LEVEL}]"
  else
    echo "local __ORACLE_SRC"
  fi
  echo "local __LOADER_SRC=[${LEVEL}["
  cat "$LOADER"
  echo ""
  echo "]${LEVEL}]"
  cat "$HERE/bench.luau"
} > "$OUT"

"$LUAU" "$OUT"
rc=$?
rm -rf "$TMP"
exit $rc
