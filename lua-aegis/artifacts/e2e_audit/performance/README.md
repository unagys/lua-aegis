# Loader performance audit evidence

## Scope

This folder contains a reproducible local comparison of the loader immediately before and after the `getgenv()` key-resolution update.

- Before source: committed `HEAD` at `cf010c289972517f126919b6a2eeb4b7d5e3f0cf`.
- After source: the current worktree loader with the `getgenv()` lookup and cleanup change.
- Before SHA-256: `316d3d41bdf30185f8559647dddb55541936ef25ecfb67bbd3ad666854cbf412`.
- After SHA-256: `061cbb0aa4699bb1a0af88a679011cdacfcad68c92f37dcfafe702e95a3030ca`.
- Source delta: `loader_change.diff`.

No database, R2 object, customer account, or customer script was read or changed by this workstream.

## Test design

The repository's standalone Luau harness runs the real loader source, AK1 crypto, sealed auth responses, artifact decrypt, compile, and handoff against an in-process v9 mock server.

The primary comparison models the user-visible input convention:

- Before: `script_key` exists in the loader global environment.
- After: `script_key` exists only in `getgenv()`.
- Ten repetitions per side for 50 KB, 120 KB, 250 KB, and 500 KB cold payloads plus a 120 KB warm-cache payload.

The control comparison passes the key as the loader vararg on both sources:

- Fifteen repetitions per side for the same five cases.
- This isolates general parse, compile, crypto, and handoff cost but does not exercise the new key lookup branch.

An additional interleaved A/B comparison alternates before and after execution order:

- Ten matched pairs at 120 KB.
- Ten matched pairs at 500 KB.
- This reduces, but does not eliminate, thermal and host-scheduling bias.

One negative control runs the before source with a key available only in `getgenv()`. It does not execute, while all measured after runs execute successfully. The debug trace records the compatibility kick message.

## Interleaved results

| Payload | Repeats per side | Before load median | After load median | Before p95 | After p95 | Before CPU-time median | After CPU-time median | Before RSS median | After RSS median |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 120 KB | 10 | 68.95 ms | 68.35 ms | 71.41 ms | 69.48 ms | 260 ms | 250 ms | 36.42 MiB | 36.31 MiB |
| 500 KB | 10 | 235.60 ms | 235.40 ms | 239.26 ms | 239.46 ms | 830 ms | 835 ms | 106.35 MiB | 105.90 MiB |

The matched median delta is `-0.95 ms` at 120 KB and `+0.05 ms` at 500 KB. These results show no material loader-time, CPU-time, or RSS regression from the compatibility update in this local harness.

The broader ten-run size matrix has median after-versus-before load-time changes of:

- 50 KB cold: `-0.37%`.
- 120 KB cold: `-6.56%`.
- 250 KB cold: `-1.59%`.
- 500 KB cold: `+2.94%`.
- 120 KB warm cache: `-2.31%`.

The interleaved result is the stronger comparison for the 120 KB and 500 KB cases because execution order is alternated.

## FPS and CPU-spike limitation

The harness's driver FPS sampler does **not** measure the loader's initial startup block. Its `task.spawn` implementation synchronously resumes the loader before the driver enters `run_frame()`. Consequently:

- The 60 FPS results cover only post-block synthetic frames.
- They do not prove that native Roblox FPS remains at 60 during loader startup.
- The reported synthetic frame series must not be labeled as Roblox FPS or MicroProfiler evidence.
- Internal `load_s` is the relevant startup-block duration in this harness.
- `/usr/bin/time -l` supplies complete-process CPU time and maximum RSS, but not time-resolved native CPU spikes.

No native Roblox MicroProfiler, render, GPU, or per-frame CPU trace was captured. A defensible native FPS or CPU-spike chart requires an instrumented Roblox client capture before and after the update.

Historical production telemetry cited by the design document reports a 6.607-second median and 18.796-second p95. It includes real network and backend latency and is context only; it is not comparable to this in-process local benchmark.

## Reproduction commands

Run from `lua-aegis/`:

```bash
OUT='artifacts/e2e_audit/performance'
mkdir -p "$OUT/raw/before" "$OUT/raw/after"
git show HEAD:lua-aegis/core/loader/loader.template.lua > "$OUT/before_loader.template.lua"
cp core/loader/loader.template.lua "$OUT/after_loader.template.lua"
shasum -a 256 "$OUT/before_loader.template.lua" "$OUT/after_loader.template.lua"
```

One timed control run:

```bash
{ /usr/bin/time -l bash scripts/loader_bench/run.sh 120000 clean "$OUT/before_loader.template.lua" > result.raw; } 2> result.time
grep -aE '^\{' result.raw | tail -1 > result.json
```

The primary-path harness variants are exact copies of `scripts/loader_bench/bench.luau` with only these mechanical changes:

- Global-key variant: assign `ENV_c.script_key = USER_KEY` and call `pcall(fn)`.
- `getgenv()` variant: assign `genv_c.script_key = USER_KEY` and call `pcall(fn)`.

Their hashes are recorded in `loader_source_sha256.txt`.

## Evidence map

- `raw/`: complete stdout traces, extracted JSON results, `/usr/bin/time -l` output, and per-folder SHA-256 manifests.
- `performance_runs.csv`: 250 batch/control run records with raw-evidence paths.
- `performance_summary.csv`: aggregate mean, median, p95, minimum, and maximum statistics.
- `performance_comparison.csv`: before/after deltas for the primary path and vararg control.
- `paired_ab_runs.csv`: matched 120 KB and 500 KB interleaved records.
- `paired_ab_summary.csv`: chart-ready interleaved aggregates.
- `performance_summary.json` and `paired_ab_summary.json`: structured report inputs.
- `derived_artifacts_sha256.txt`: hashes for all derived tables and JSON summaries.

