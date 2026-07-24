#!/usr/bin/env bash
# - full end-to-end bench matrix: clean across sizes + every attack scenario. captures each - \\
# - run's result JSON into out_matrix/. real execution (loader -> user-script execute).     - \\
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OUTDIR="$HERE/out_matrix"
mkdir -p "$OUTDIR"

run_one() {
  local size="$1" scen="$2" tmo="$3" tag="$4"
  local raw="$OUTDIR/${tag}.raw"
  BENCH_DEBUG=false bash "$HERE/debug_run.sh" "$size" "$scen" "$tmo" > "$raw" 2>&1
  local json
  json="$(grep -aE '^\{' "$raw" | tail -1)"
  echo "$json" > "$OUTDIR/${tag}.json"
  local ex fps load kick
  ex="$(printf '%s' "$json" | grep -aoE '"executed":[a-z]+' | head -1)"
  fps="$(printf '%s' "$json" | grep -aoE '"driver_fps_avg":[0-9.]+' | head -1)"
  load="$(printf '%s' "$json" | grep -aoE '"load_s":[0-9.]+' | head -1)"
  kick="$(printf '%s' "$json" | grep -aoE '"kick_reason":"[^"]*"' | head -1)"
  printf '%-22s size=%-7s %s %s %s %s\n' "$tag" "$size" "${ex:-executed:?}" "${fps:-fps:?}" "${load:-load:none}" "${kick:-}"
}

echo "=== CLEAN across sizes ==="
run_one 50000  clean 15 clean_50k
run_one 120000 clean 15 clean_120k
run_one 250000 clean 18 clean_250k
run_one 500000 clean 22 clean_500k

echo "=== ATTACK scenarios (must NOT execute; expect kick) ==="
run_one 120000 tamper_loadstring 12 attack_tamper
run_one 120000 crack_replay      12 attack_crack
run_one 120000 bad_key           12 attack_badkey
run_one 120000 corrupt_blob      12 attack_corrupt
run_one 120000 env_tamper        12 attack_env_tamper
echo "=== done -> $OUTDIR ==="
