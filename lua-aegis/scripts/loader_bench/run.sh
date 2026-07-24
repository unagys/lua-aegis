#!/usr/bin/env bash
# - loader_bench runner: embeds the loader template as a long-string (luau has no io), injects - \\
# - params, runs the harness, prints the result JSON. usage: run.sh <bytes> <scenario> [loader] - \\
set -euo pipefail

BYTES="${1:-120000}"
SCEN="${2:-clean}"
HERE="$(cd "$(dirname "$0")" && pwd)"
LOADER="${3:-$HERE/../../core/loader/loader.template.lua}"
LUAU="${LUAU_BIN:-/opt/homebrew/bin/luau}"

# pick a long-bracket level not present in the source
LEVEL="====="
for lv in "=====" "======" "=======" "========"; do
  if ! grep -q "]${lv}]" "$LOADER"; then LEVEL="$lv"; break; fi
done

TMP="$(mktemp -d)"
OUT="$TMP/bench_run.luau"
{
  echo "local __SCR_BYTES=${BYTES}"
  echo "local __SCENARIO='${SCEN}'"
  echo "local __BENCH_DEBUG=${BENCH_DEBUG:-false}"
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
