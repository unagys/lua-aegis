// - throwaway smoke for the SSRF connect-time guard (Tier 2). delete after verifying.                - \\
// - proves: (1) assert_url_safe classifies internal literal IPs as blocked + public as allowed (the   - \\
// - shared __is_blocked_address classifier the connect hook reuses), (2) ssrf_safe_dispatcher() is a  - \\
// - stable singleton, (3) the connect-time lookup hook actually BLOCKS a hostname that resolves to a  - \\
// - private IP — `localhost` → 127.0.0.1 — so the socket never opens (no external network needed).    - \\

import { assert_url_safe, ssrf_safe_dispatcher } from '../core/security/ssrf'

let __ok = 0, __fail = 0
function A(cond: boolean, label: string): void {
  if (cond) { __ok++;   console.log(`[OK]   ${label}`) }
  else      { __fail++; console.error(`[FAIL] ${label}`) }
}

async function main(): Promise<void> {

  // !!! 1. classifier: internal literal IPs must be blocked, public must pass (no DNS = deterministic). !!! \\
  const __blocked = [
    'http://127.0.0.1/',            // - loopback - \\
    'http://10.0.0.5/',             // - RFC1918 - \\
    'http://192.168.1.1/',          // - RFC1918 - \\
    'http://169.254.169.254/',      // - cloud metadata (link-local) - \\
    'http://[::1]/',                // - IPv6 loopback - \\
    'http://[::ffff:127.0.0.1]/',   // - IPv4-mapped loopback - \\
    'http://100.64.0.1/',           // - CGNAT - \\
  ]
  for (const u of __blocked) {
    const r = await assert_url_safe(u)
    A(!r.ok, `1. blocked: ${u} → ${r.ok ? 'ALLOWED (bug)' : r.reason}`)
  }

  // - public literal IPs must pass the shape/IP gate (no DNS). - \\
  for (const u of ['http://1.1.1.1/', 'https://8.8.8.8/']) {
    const r = await assert_url_safe(u)
    A(r.ok, `1. allowed: ${u} → ${r.ok ? 'ok' : r.reason}`)
  }

  // - scheme + internal-hostname gates. - \\
  A(!(await assert_url_safe('ftp://1.1.1.1/')).ok,        '1. bad scheme rejected')
  A(!(await assert_url_safe('http://localhost/')).ok,     '1. localhost hostname rejected')
  A(!(await assert_url_safe('http://foo.internal/')).ok,  '1. .internal suffix rejected')

  // !!! 2. dispatcher singleton — same instance across calls (stateless hook, pooled connections). !!! \\
  const d1 = ssrf_safe_dispatcher()
  const d2 = ssrf_safe_dispatcher()
  A(d1 === d2,                       '2. ssrf_safe_dispatcher() returns a stable singleton')
  A(typeof (d1 as { dispatch?: unknown }).dispatch === 'function', '2. dispatcher looks like an undici Dispatcher')

  // !!! 3. connect-time hook BLOCKS a hostname resolving to a private IP. localhost → 127.0.0.1 is  !!! \\
  // !!! local + deterministic. with the hook the lookup itself rejects, so the socket never opens.  !!! \\
  // !!! we assert it throws AND that the failure is the SSRF block (our marker in the cause chain), !!! \\
  // !!! distinguishing it from a plain ECONNREFUSED that would happen without the hook.             !!! \\
  let __threw = false
  let __cause = ''
  try {
    await fetch('http://localhost:9999/', {
      dispatcher: ssrf_safe_dispatcher(),
      signal    : AbortSignal.timeout(3_000),
    } as RequestInit & { dispatcher: ReturnType<typeof ssrf_safe_dispatcher> })
  } catch (e) {
    __threw = true
    // - walk the error/cause chain collecting messages + codes for the assertion. - \\
    let __cur: unknown = e
    for (let i = 0; i < 6 && __cur; i++) {
      const __o = __cur as { message?: string; code?: string; cause?: unknown }
      __cause += ` ${__o.message ?? ''} ${__o.code ?? ''}`
      __cur = __o.cause
    }
  }
  A(__threw, '3. fetch via guarded dispatcher to localhost THREW (connect blocked)')
  A(/ssrf_blocked_connect_time|ENOTFOUND/.test(__cause),
    `3. failure is the SSRF connect-time block (not ECONNREFUSED) → cause:${__cause.trim()}`)

  console.log(`\n${__fail === 0 ? 'PASS' : 'FAIL'} — ${__ok} ok, ${__fail} fail`)
  if (__fail > 0) process.exit(1)

}

main().catch(e => { console.error('smoke crashed:', e); process.exit(1) })
