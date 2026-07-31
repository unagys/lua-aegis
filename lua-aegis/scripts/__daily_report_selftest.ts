import { spawn }          from 'node:child_process'
import { promises as fs } from 'node:fs'
import * as os            from 'node:os'
import * as path          from 'node:path'

// - end to end selftest for the daily report. runs the REAL aggregation against the configured redis + - \\
// - supabase, renders the PDF with the real python generator, and checks the TS -> python dataset       - \\
// - contract by reading every key the generator actually asks for out of gen_daily_report.py.           - \\
// -                                                                                                     - \\
// - It never writes to PostgreSQL or sends a Discord DM. The tally check uses synthetic Redis keys and   - \\
// - removes only those exact keys, so production execution is blocked below. Run it with:                 - \\
// -   npx tsx --env-file=.env.local scripts/__daily_report_selftest.ts [YYYY-MM-DD] > /tmp/out.txt 2>&1  - \\

const __pdf_min_bytes = 50_000

// - synthetic day + executor used only by the tally round trip below, so cleanup can be exact and can - \\
// - never touch a real reporting day or a real executor's log. - \\
const __probe_day      = '1999-01-01'
const __probe_executor = 'selftest-probe-fingerprint'

let __passed = 0
let __failed = 0

/**
 * @description record one assertion result.
 * @param {boolean} ok - whether the assertion held.
 * @param {string} label - what was asserted.
 * @param {string} [detail] - observed value, printed either way.
 * @returns {void}
 */
function check(ok: boolean, label: string, detail = ''): void {

  if (ok) __passed += 1
  else __failed += 1
  console.log(`[ - SELFTEST - ] ${ok ? 'pass' : 'FAIL'} ${label}${detail ? ` :: ${detail}` : ''}`)

}

/**
 * @description every dataset key the python generator reads, scraped from its source so this test fails
 *   the moment either side of the contract drifts.
 * @param {string} source - contents of gen_daily_report.py.
 * @returns {string[]}
 */
function generator_keys(source: string): string[] {

  const __keys = new Set<string>()
  for (const __m of source.matchAll(/DATA\.get\(\s*"([a-z0-9_]+)"/g))   __keys.add(__m[1])
  for (const __m of source.matchAll(/DATA\[\s*"([a-z0-9_]+)"\s*\]/g))   __keys.add(__m[1])
  return [...__keys].sort()

}

/**
 * @description render the dataset with the bundled python generator.
 * @param {string} json_path - dataset path.
 * @param {string} pdf_path - destination pdf path.
 * @param {string} out_dir - chart output directory.
 * @returns {Promise<{ code: number | null; output: string }>}
 */
async function render(json_path: string, pdf_path: string, out_dir: string): Promise<{ code: number | null; output: string }> {

  const __gen    = path.join(process.cwd(), 'scripts', 'reports', 'gen_daily_report.py')
  const __python = (process.env.AEGIS_PYTHON ?? '').trim() || 'python3'

  return new Promise((resolve) => {
    let __output = ''
    const __child = spawn(__python, [__gen], {
      env: { ...process.env, AEGIS_REPORT_JSON: json_path, AEGIS_REPORT_PDF: pdf_path, AEGIS_REPORT_OUT: out_dir },
    })
    __child.stdout.on('data', (__d) => { __output += String(__d) })
    __child.stderr.on('data', (__d) => { __output += String(__d) })
    __child.on('error', (__e) => resolve({ code: 1, output: `${__output}${__e.message}` }))
    __child.on('exit', (__code) => resolve({ code: __code, output: __output }))
  })

}

/**
 * @description prove the uncapped daily counters end to end: write a known set of events through the
 *   real record() helpers, read them back through read_daily_tally(), then remove exactly the keys this
 *   probe created. everything is scoped to a synthetic 1999 day and a synthetic executor name, so no
 *   real reporting day, executor log or operator dashboard row is touched.
 * @returns {Promise<void>}
 */
async function tally_round_trip(): Promise<void> {

  const __exec_log = await import('../core/cache/exec_log')
  const __redis_mod = await import('../core/cache/redis')
  const __redis     = __redis_mod.get_redis()

  if (!__redis) {
    check(false, 'redis is reachable for the tally round trip', 'get_redis() returned null')
    return
  }

  // - a fixed instant inside the synthetic WIB day. - \\
  const __ts = new Date(`${__probe_day}T05:00:00+07:00`).getTime()

  for (let __i = 0; __i < 7; __i += 1) {
    __exec_log.record({ ts: __ts, executor: __probe_executor, outcome: 'ok',
                        script_name: 'selftest probe script', loader_version: 9 })
  }
  for (let __i = 0; __i < 3; __i += 1) {
    __exec_log.record({ ts: __ts, executor: __probe_executor, outcome: 'fail', code: 'selftest_probe_code' })
  }

  // - the writes are fire and forget by design, so give them a moment to land. - \\
  await new Promise((r) => setTimeout(r, 600))

  const __tally = await __exec_log.read_daily_tally(__probe_day)
  check(__tally.exec_ok[__probe_executor] === 7, 'tally counted every success', String(__tally.exec_ok[__probe_executor]))
  check(__tally.exec_fail[__probe_executor] === 3, 'tally counted every failure', String(__tally.exec_fail[__probe_executor]))
  check(__tally.fail_code['selftest_probe_code'] === 3, 'tally grouped the failure code', String(__tally.fail_code['selftest_probe_code']))
  check(__tally.script['selftest probe script'] === 7, 'tally grouped the script name', String(__tally.script['selftest probe script']))
  check(__tally.loader_version['9'] === 7, 'tally grouped the loader version', String(__tally.loader_version['9']))
  check(__tally.hour_ok['5'] === 7 && __tally.hour_fail['5'] === 3,
        'tally bucketed by wib hour', `ok ${__tally.hour_ok['5']} fail ${__tally.hour_fail['5']}`)

  // - the counters are NOT capped, unlike the rolling list: ten events must be ten, not a page of ten. - \\
  const __total_ok = Object.values(__tally.exec_ok).reduce((a, b) => a + b, 0)
  check(__total_ok === 7, 'daily total is exact, not a capped excerpt', String(__total_ok))

  // - cleanup: only the keys this probe created, named explicitly, no globs. - \\
  const __buckets = ['exec', 'execfail', 'code', 'hour', 'failhour', 'script', 'lver']
  for (const __b of __buckets) await __redis.del(`tally:${__probe_day}:${__b}`)
  await __redis.del(`execlog:${__probe_executor}`)
  await __redis.srem('execlog:headers', __probe_executor)

  const __after = await __exec_log.read_daily_tally(__probe_day)
  const __left  = Object.values(__after).reduce((a, m) => a + Object.keys(m).length, 0)
  check(__left === 0, 'probe keys removed after the round trip', `${__left} fields left`)

  const __in_headers = await __redis.sismember('execlog:headers', __probe_executor)
  check(__in_headers === 0, 'probe executor removed from the operator header set', String(__in_headers))

}

/**
 * @description run the end to end selftest and exit non-zero on any failed assertion.
 * @returns {Promise<void>}
 */
async function main(): Promise<void> {

  if (process.env.NODE_ENV === 'production') {
    throw new Error('destructive Redis selftest blocked in production')
  }

  // - imported lazily so the env file is applied before supabase / redis read process.env. - \\
  const __report = await import('../controller/cron/daily_report.controller')
  const __wib    = await import('../core/database/dal/loader_debug_daily')

  const __day = (process.argv[2] ?? '').match(/^\d{4}-\d{2}-\d{2}$/)
    ? process.argv[2]
    : __wib.wib_day(new Date(Date.now() - 24 * 3600 * 1000))

  console.log(`[ - SELFTEST - ] aggregating the whole system for ${__day}`)
  const __t0   = Date.now()
  const __data = await __report.aggregate_report_data(__day)
  const __ms   = Date.now() - __t0
  console.log(`[ - SELFTEST - ] aggregation finished in ${__ms} ms`)

  // - shape and invariants - \\
  check(__data.day === __day, 'dataset reports the requested day', __data.day)
  check(__data.exec_hourly.length === 24, 'hourly execution series has 24 slots', String(__data.exec_hourly.length))
  check(__data.fail_hourly.length === 24, 'hourly failure series has 24 slots', String(__data.fail_hourly.length))
  check(Array.isArray(__data.executors) && __data.executors.length > 0, 'executor table is populated', String(__data.executors.length))
  check(__data.exec_total >= __data.beacons_sampled,
        'exact execution total is at least the beacon sample', `${__data.exec_total} >= ${__data.beacons_sampled}`)
  check(__data.success_pct >= 0 && __data.success_pct <= 100, 'success rate is a percentage', String(__data.success_pct))
  check(__data.p95 >= __data.p50, 'p95 is at or above the median', `${__data.p95} >= ${__data.p50}`)
  check(typeof __data.sampling.subject === 'number' && __data.sampling.subject > 0,
        'beacon sampling caps are reported', JSON.stringify(__data.sampling))
  check(typeof (__data.cloudflare as { configured?: boolean }).configured === 'boolean',
        'cloudflare block always states whether it is configured',
        String((__data.cloudflare as { configured?: boolean }).configured))
  check(Object.keys(__data.platform).length > 0, 'platform snapshot returned fields', String(Object.keys(__data.platform).length))
  check(Object.keys(__data.infra).length > 0, 'infrastructure snapshot returned fields', String(Object.keys(__data.infra).length))

  // - the machine. procfs only exists on linux, so on a dev mac the contract is that the block still - \\
  // - states it could not measure rather than reporting zeros as if they were real.                  - \\
  const __vps = __data.vps as {
    available?: boolean; cpu?: Record<string, unknown>; memory?: Record<string, unknown>
    app?: Record<string, unknown>; cores?: unknown[]; disks?: unknown[]; network?: unknown[]
    processes?: Record<string, unknown>; probe_ms?: number
  }
  check(typeof __vps.available === 'boolean', 'vps block always states whether it could measure the host',
        String(__vps.available))
  check(typeof __vps.app?.node_version === 'string', 'vps block reports the application runtime on every platform',
        String(__vps.app?.node_version))
  check(typeof __vps.probe_ms === 'number' && (__vps.probe_ms as number) < 5_000,
        'host probe finished inside its sampling budget', `${__vps.probe_ms} ms`)
  check(Number(__vps.cpu?.cores ?? 0) > 0, 'vps block reports a core count', String(__vps.cpu?.cores))
  check(Number(__vps.memory?.total_mb ?? 0) > 0, 'vps block reports physical memory', String(__vps.memory?.total_mb))

  if (__vps.available) {
    check((__vps.cores?.length ?? 0) > 0, 'per core utilisation was sampled', String(__vps.cores?.length))
    check((__vps.disks?.length ?? 0) > 0, 'at least one filesystem was measured', String(__vps.disks?.length))
    check((__vps.network?.length ?? 0) > 0, 'at least one network interface was measured', String(__vps.network?.length))
    check(Number(__vps.processes?.total ?? 0) > 0, 'the process table was read', String(__vps.processes?.total))
  } else {
    console.log('[ - SELFTEST - ] host is not linux, so the procfs assertions are skipped by design')
  }

  check(typeof (__data.web as { available?: boolean }).available === 'boolean',
        'web tier block always states whether the counters were readable',
        String((__data.web as { available?: boolean }).available))
  check(!JSON.stringify(__data.web).includes('top_keys_raw'),
        'web tier block never carries raw api keys into the report', 'no key material')

  // - TS -> python contract: every key the generator reads must exist in the dataset. - \\
  const __source  = await fs.readFile(path.join(process.cwd(), 'scripts', 'reports', 'gen_daily_report.py'), 'utf8')
  const __wanted  = generator_keys(__source)
  const __present = new Set(Object.keys(__data))
  const __missing = __wanted.filter(__k => !__present.has(__k))
  check(__missing.length === 0, `generator reads ${__wanted.length} dataset keys, all present`,
        __missing.length ? `missing: ${__missing.join(', ')}` : 'no drift')

  // - real render of the real dataset - \\
  const __dir  = await fs.mkdtemp(path.join(os.tmpdir(), 'aegis_selftest_'))
  const __json = path.join(__dir, 'data.json')
  const __pdf  = path.join(__dir, `lua-aegis_daily_report_${__day}.pdf`)
  try {
    await fs.writeFile(__json, JSON.stringify(__data), 'utf8')

    const __render = await render(__json, __pdf, __dir)
    check(__render.code === 0, 'python generator exited cleanly', `code ${__render.code} ${__render.output.trim()}`)

    const __stat = await fs.stat(__pdf).catch(() => null)
    check(__stat != null && __stat.size > __pdf_min_bytes, 'pdf rendered at a plausible size',
          __stat ? `${__stat.size} bytes` : 'missing')
  } finally {
    await fs.rm(__dir, { recursive: true, force: true })
  }

  console.log('[ - SELFTEST - ] uncapped daily counter round trip')
  await tally_round_trip()

  console.log(`[ - SELFTEST - ] ${__passed} passed, ${__failed} failed`)
  process.exit(__failed === 0 ? 0 : 1)

}

main().catch((e) => {
  console.log('[ - SELFTEST - ] threw:', JSON.stringify(e, Object.getOwnPropertyNames(e)))
  process.exit(1)
})
