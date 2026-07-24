#!/usr/bin/env bash
# - debug harness runner: assemble embedded loader + bench, run under a pty so luau flushes, - \\
# - with a hard watchdog. usage: debug_run.sh <bytes> <scenario> <timeout_s> - \\
set -uo pipefail

BYTES="${1:-120000}"
SCEN="${2:-clean}"
TMO="${3:-30}"
HERE="$(cd "$(dirname "$0")" && pwd)"
LOADER="$HERE/../../core/loader/loader.template.lua"
LUAU="${LUAU_BIN:-/opt/homebrew/bin/luau}"

LEVEL="====="
for lv in "=====" "======" "=======" "========"; do
  if ! grep -q "]${lv}]" "$LOADER"; then LEVEL="$lv"; break; fi
done

OUT="$(mktemp -t bench_run.XXXXXX).luau"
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

echo "[debug_run] assembled -> $OUT (scenario=$SCEN bytes=$BYTES timeout=${TMO}s)"

( sleep "$TMO"; pkill -9 -f "$OUT" >/dev/null 2>&1 ) &
KILLER=$!
script -q /dev/null "$LUAU" "$OUT"
RC=$?
kill "$KILLER" >/dev/null 2>&1
echo "[debug_run] exit_rc=$RC out_file=$OUT"
