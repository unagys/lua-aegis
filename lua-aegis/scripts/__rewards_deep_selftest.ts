import { createServer }             from 'node:http'
import type { Server }              from 'node:http'
import type { AddressInfo }         from 'node:net'

// - rewards deep self-test. mirrors scripts/__store_deep_selftest.ts: real modules, no mocks of our     - \\
// - own code, and a throwaway HTTP server standing in for the third-party provider so every reply shape - \\
// - (TRUE / FALSE / INVALID TOKEN / 302 / timeout) can be exercised without a publisher account.        - \\
// -                                                                                                      - \\
// - SCOPE: provider-contract behaviour and the pure helpers. it deliberately performs NO database writes  - \\
// - so it is safe to run against any environment. the DB-backed scenarios (replay, velocity floor,        - \\
// - invite reversal) belong in a run against a disposable test project — see the checklist in the PR.     - \\
// -                                                                                                        - \\
// - run: npm run rewards-selftest                                                                            - \\
// -                                                                                                           - \\
// - the env file is REQUIRED, not optional: modules in the import chain validate env vars at module scope,     - \\
// - so a plain tsx invocation dies before a single assertion runs. no env value is used as test input; the     - \\
// - session secret only has to exist so ip hashing produces a stable value on both sides of a comparison.      - \\

let __pass = 0
let __fail = 0

/**
 * @description assert one expectation and record it.
 * @param {string}  label
 * @param {boolean} ok
 * @param {string}  detail  printed when the assertion fails
 * @returns {void}
 */
function check(label: string, ok: boolean, detail = ''): void {

  if (ok) { __pass += 1; console.log(`  pass  ${label}`) }
  else    { __fail += 1; console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`) }

}

/**
 * @description start the stand-in provider. the path decides the reply, so one server covers every case.
 * @returns {Promise<{ server: Server; base: string }>}
 */
async function start_fake_provider(): Promise<{ server: Server; base: string }> {

  const server = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0]

    if (path === '/true')         { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('TRUE');          return }
    if (path === '/false')        { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('FALSE');         return }
    if (path === '/invalid')      { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('INVALID TOKEN'); return }
    if (path === '/redirect')     { res.writeHead(302, { location: 'https://example.com/' }); res.end();            return }
    if (path === '/server-error') { res.writeHead(500); res.end('boom');                                            return }
    if (path === '/html')         { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!DOCTYPE html><html></html>'); return }

    // - work.ink token shapes. '203.0.113.7' is the ip the selftest hashes as the expected value. - \\
    if (path.startsWith('/wi/ok'))      { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ valid: true,  info: { token: 't', createdAt: new Date().toISOString(),                            byIp: '203.0.113.7',  linkId: 'l', expiresAfter: '1h' } })); return }
    if (path.startsWith('/wi/otherip')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ valid: true,  info: { token: 't', createdAt: new Date().toISOString(),                            byIp: '198.51.100.9', linkId: 'l', expiresAfter: '1h' } })); return }
    if (path.startsWith('/wi/stale'))   { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ valid: true,  info: { token: 't', createdAt: new Date(Date.now() - 3600_000).toISOString(),        byIp: '203.0.113.7',  linkId: 'l', expiresAfter: '1h' } })); return }
    if (path.startsWith('/wi/invalid')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ valid: false })); return }

    if (path === '/hang')         { /* never respond — exercises the abort budget */                                return }

    res.writeHead(404); res.end('nope')
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  return { server, base: `http://127.0.0.1:${port}` }

}

async function main(): Promise<void> {

  const { server, base } = await start_fake_provider()

  console.log('\n[ - REWARDS SELFTEST - ] provider contract\n')

  // - import AFTER the endpoint override is in place: the adapter reads it per call, but keeping the - \\
  // - order explicit avoids a future refactor silently capturing the live URL at import time.         - \\
  process.env.REWARDS_LINKVERTISE_ENDPOINT = `${base}/false`
  const { linkvertise } = await import('../core/integrations/rewards/providers/linkvertise')

  const cases: { path: string; expect: string; label: string }[] = [
    { path: '/true',         expect: 'verified',    label: 'TRUE is a verified completion' },
    { path: '/false',        expect: 'rejected',    label: 'FALSE is a real rejection' },
    { path: '/invalid',      expect: 'unavailable', label: 'INVALID TOKEN is a config fault, not a bypass' },
    { path: '/redirect',     expect: 'unavailable', label: '302 is never followed and never grants' },
    { path: '/server-error', expect: 'unavailable', label: 'a 5xx does not blame the visitor' },
    { path: '/html',         expect: 'unavailable', label: 'an HTML body is contract drift, not a rejection' },
  ]

  for (const c of cases) {
    process.env.REWARDS_LINKVERTISE_ENDPOINT = `${base}${c.path}`
    const r = await linkvertise.verify_completion('ct-selftest', 'deadbeef', { anti_bypass_token: 'tok' })
    check(c.label, r.status === c.expect, `got ${r.status} (${r.detail ?? '-'})`)
  }

  // - a missing token or hash must never read as 'rejected': both are owner setup gaps, and calling  - \\
  // - them bypass attempts is how honest visitors end up blacklisted.                                 - \\
  const no_token = await linkvertise.verify_completion('ct-selftest', 'deadbeef', {})
  check('missing provider token reports unavailable', no_token.status === 'unavailable', `got ${no_token.status}`)

  const no_hash = await linkvertise.verify_completion('ct-selftest', '', { anti_bypass_token: 'tok' })
  check('missing callback hash reports unavailable', no_hash.status === 'unavailable', `got ${no_hash.status}`)

  console.log('\n[ - REWARDS SELFTEST - ] provider self-test diagnostics\n')

  process.env.REWARDS_LINKVERTISE_ENDPOINT = `${base}/false`
  const st_ok = await linkvertise.selftest!({} as never, { anti_bypass_token: 'tok' })
  check('selftest passes when the token authenticates', st_ok.ok === true, JSON.stringify(st_ok.checks))

  process.env.REWARDS_LINKVERTISE_ENDPOINT = `${base}/invalid`
  const st_bad = await linkvertise.selftest!({} as never, { anti_bypass_token: 'tok' })
  check('selftest names a bad token', st_bad.ok === false && st_bad.checks.some(c => c.id === 'token'), JSON.stringify(st_bad.checks))

  process.env.REWARDS_LINKVERTISE_ENDPOINT = `${base}/redirect`
  const st_drift = await linkvertise.selftest!({} as never, { anti_bypass_token: 'tok' })
  check('selftest flags contract drift on a redirect', st_drift.ok === false, JSON.stringify(st_drift.checks))

  const st_none = await linkvertise.selftest!({} as never, {})
  check('selftest reports a missing token without calling out', st_none.ok === false, JSON.stringify(st_none.checks))

  console.log('\n[ - REWARDS SELFTEST - ] retired providers\n')

  const { get_provider_adapter, is_retired_provider } = await import('../core/integrations/rewards')
  check('Rinku.pro is retired',            is_retired_provider('Rinku.pro'))
  check('BstShrt is retired',              is_retired_provider('BstShrt'))
  check('retired ids resolve to no adapter', get_provider_adapter('Rinku.pro') === null)
  check('Linkvertise still resolves',        get_provider_adapter('Linkvertise') !== null)

  console.log('\n[ - REWARDS SELFTEST - ] trust-redirect providers\n')

  const { lockr } = await import('../core/integrations/rewards/providers/lockr')
  const lockr_v   = await lockr.verify_completion('ct', '', {})
  check('Lockr verifies by trust', lockr_v.status === 'verified', lockr_v.status)

  const { probe_locker_link } = await import('../core/integrations/rewards/providers/_trust_redirect')
  const locker_live = await probe_locker_link('Demo', `${base}/true`)
  check('locker selftest reaches an allowed live link', locker_live.status === 'pass', JSON.stringify(locker_live))

  const locker_dead = await probe_locker_link('Demo', `${base}/does-not-exist`)
  check('locker selftest catches an allowed dead link', locker_dead.status === 'fail', JSON.stringify(locker_dead))

  const locker_blocked = await probe_locker_link('Lockr.so', `${base}/true`)
  check('locker selftest refuses a mismatched host before fetching it', locker_blocked.status === 'fail', JSON.stringify(locker_blocked))

  console.log('\n[ - REWARDS SELFTEST - ] client attestation helpers\n')

  const { position_from_step_url } = await import('../app/ad-reward/[slug]/_attest')
  check('step url yields its position',        position_from_step_url('/api/v3/r/abc/p/3') === 3)
  check('step url with a query still parses',  position_from_step_url('/api/v3/r/abc/p/12?x=1') === 12)
  check('a non-step url yields zero',          position_from_step_url('/api/v3/r/abc/s') === 0)

  console.log('\n[ - REWARDS SELFTEST - ] locker url host binding\n')

  const { check_provider_link_host } = await import('../core/integrations/rewards/link_host')

  const host_cases: { provider: string; url: string; ok: boolean; label: string }[] = [
    { provider: 'Lockr.so',    url: 'https://lockr.so/abc',             ok: true,  label: 'lockr apex is accepted' },
    { provider: 'Lockr.so',    url: 'https://go.lockr.net/abc',         ok: true,  label: 'lockr subdomain is accepted' },
    { provider: 'Lockr.so',    url: 'https://evil.example.com/abc',     ok: false, label: 'a foreign host is rejected for lockr' },
    { provider: 'Lockr.so',    url: 'https://notlockr.so/abc',          ok: false, label: 'a lookalike host is rejected' },
    { provider: 'Lootlabs',    url: 'https://loot-link.com/s?x=1',      ok: true,  label: 'a known lootlabs mirror is accepted' },
    { provider: 'Lootlabs',    url: 'https://example.com/callback',     ok: false, label: 'a foreign host is rejected for lootlabs' },
    { provider: 'Linkvertise', url: 'https://link-to.net/1/2',          ok: true,  label: 'a linkvertise alias domain is accepted' },
    { provider: 'Work.ink',    url: 'https://work.ink/x?token={TOKEN}', ok: true,  label: 'work.ink apex is accepted' },
    { provider: 'Cuty.io',     url: 'https://cuty.io/abc',              ok: true,  label: 'cuty.io apex is accepted' },
    { provider: 'Shrtfly',     url: 'https://shrinkearn.com/abc',       ok: false, label: 'one shortener cannot stand in for another' },
    { provider: 'Lockr.so',    url: 'javascript:alert(1)',              ok: false, label: 'a javascript url is rejected' },
    { provider: 'Lockr.so',    url: 'not a url at all',                 ok: false, label: 'an unparseable url is rejected' },
    { provider: 'Lockr.so',    url: '',                                 ok: true,  label: 'an empty url is left to the other validators' },
    { provider: 'Demo',        url: 'https://anything.example/x',       ok: true,  label: 'a provider with no domain list is not host-checked' },
  ]

  for (const c of host_cases) {
    const v = check_provider_link_host(c.provider, c.url)
    check(c.label, v.ok === c.ok, `got ok=${v.ok}`)
  }

  const { probe_provider_host } = await import('../core/integrations/rewards/providers/_trust_redirect')
  check('the connection test surfaces a wrong-domain locker link',
        probe_provider_host('Lockr.so', 'https://evil.example.com/x').status === 'fail')
  check('the connection test passes a correct locker link',
        probe_provider_host('Lockr.so', 'https://lockr.so/x').status === 'pass')

  console.log('\n[ - REWARDS SELFTEST - ] work.ink token binding\n')

  const { workink }        = await import('../core/integrations/rewards/providers/workink')
  const { hash_ip }        = await import('../core/crypto/hash')
  const { session_secret } = await import('../lib/env')
  const expected_ip_hash   = await hash_ip('203.0.113.7', session_secret())
  const wi_token           = '00000000-0000-4000-8000-000000000000'
  const wi_cfg             = { expected_ip_hash, single_use: false }

  process.env.REWARDS_WORKINK_ENDPOINT = `${base}/wi/ok`
  const wi_ok = await workink.verify_completion('ct', wi_token, wi_cfg)
  check('a fresh token minted for the same ip verifies', wi_ok.status === 'verified', `${wi_ok.status} (${wi_ok.detail ?? '-'})`)

  process.env.REWARDS_WORKINK_ENDPOINT = `${base}/wi/otherip`
  const wi_ip = await workink.verify_completion('ct', wi_token, wi_cfg)
  check('a token minted for another ip is rejected', wi_ip.status === 'rejected' && wi_ip.detail === 'ip_mismatch', `${wi_ip.status} (${wi_ip.detail ?? '-'})`)

  process.env.REWARDS_WORKINK_ENDPOINT = `${base}/wi/stale`
  const wi_old = await workink.verify_completion('ct', wi_token, wi_cfg)
  check('a token older than our ceiling is rejected', wi_old.status === 'rejected' && wi_old.detail === 'token_stale', `${wi_old.status} (${wi_old.detail ?? '-'})`)

  process.env.REWARDS_WORKINK_ENDPOINT = `${base}/wi/invalid`
  const wi_bad = await workink.verify_completion('ct', wi_token, wi_cfg)
  check('a token work.ink calls invalid is rejected', wi_bad.status === 'rejected', wi_bad.status)

  process.env.REWARDS_WORKINK_ENDPOINT = `${base}/server-error`
  const wi_dn = await workink.verify_completion('ct', wi_token, wi_cfg)
  check('a work.ink outage reports unavailable, not rejection', wi_dn.status === 'unavailable', wi_dn.status)

  const wi_missing = await workink.verify_completion('ct', '', wi_cfg)
  check('a missing work.ink token is an owner setup gap', wi_missing.status === 'unavailable', wi_missing.status)

  // - callback provenance. these assertions exist because the first cut of this gate hard-blocked every  - \\
  // - client that simply does not send Sec-Fetch-Site — older mobile in-app webviews — and those visitors - \\
  // - saw "Bypassing Detected!" on every single attempt. a real customer reported it on a Shrtfly reward. - \\
  console.log('\n[ - REWARDS SELFTEST - ] callback provenance\n')

  delete process.env.REWARDS_ORIGIN_REQUIRE_SFS
  delete process.env.REWARDS_PROVIDER_REFERER_ENFORCE
  const { evaluate_origin, visitor_err_code } = await import('../core/security/userscript_defense')

  const shrtfly = { provider: 'Shrtfly', is_trust_redirect: true }

  const o_absent = evaluate_origin({ sfs: '', referer: '', ...shrtfly })
  check('an absent Sec-Fetch-Site does not block a trust-redirect completion', o_absent.tier1 === false, JSON.stringify(o_absent))
  check('an absent Sec-Fetch-Site is still reported for review',              o_absent.sfs_absent === true)

  const o_absent_ref = evaluate_origin({ sfs: '', referer: 'https://ads.example-network.com/x', ...shrtfly })
  check('an unrecognised referer on a provider with no allowlist entry passes', o_absent_ref.tier1 === false && o_absent_ref.tier2 === false, JSON.stringify(o_absent_ref))

  const o_cross = evaluate_origin({ sfs: 'cross-site', referer: 'https://shrtfly.com/abc', ...shrtfly })
  check('a normal cross-site provider redirect passes', o_cross.tier1 === false && o_cross.tier2 === false, JSON.stringify(o_cross))

  const o_none = evaluate_origin({ sfs: 'none', referer: '', ...shrtfly })
  check('a ShrtFly new-context completion is not mistaken for a pasted callback', o_none.tier1 === false, JSON.stringify(o_none))

  const o_none_other = evaluate_origin({ sfs: 'none', referer: '', provider: 'Lockr.so', is_trust_redirect: true })
  check('another trust provider still blocks a pasted callback url', o_none_other.tier1 === true, JSON.stringify(o_none_other))

  const o_inpage = evaluate_origin({ sfs: 'same-origin', referer: 'https://luaegis.net/ad-reward/x', ...shrtfly })
  check('an in-page jump straight to the callback still blocks', o_inpage.tier1 === true, JSON.stringify(o_inpage))

  const o_unlocker = evaluate_origin({ sfs: 'cross-site', referer: 'https://izen.lol/', ...shrtfly })
  check('an unlocker referer still blocks', o_unlocker.tier1 === true && o_unlocker.is_bypass === true, JSON.stringify(o_unlocker))

  const o_unlocker_none = evaluate_origin({ sfs: 'none', referer: 'https://izen.lol/', ...shrtfly })
  check('an unlocker referer blocks ShrtFly even in a new context', o_unlocker_none.tier1 === true && o_unlocker_none.is_bypass === true, JSON.stringify(o_unlocker_none))

  const o_verified = evaluate_origin({ sfs: 'same-origin', referer: '', provider: 'Linkvertise', is_trust_redirect: false })
  check('a verified provider is not judged on navigation shape', o_verified.tier1 === false, JSON.stringify(o_verified))

  process.env.REWARDS_ORIGIN_REQUIRE_SFS = '1'
  const o_strict = evaluate_origin({ sfs: '', referer: '', ...shrtfly })
  check('owners can opt in to blocking an absent Sec-Fetch-Site', o_strict.tier1 === true, JSON.stringify(o_strict))
  delete process.env.REWARDS_ORIGIN_REQUIRE_SFS

  process.env.REWARDS_PROVIDER_REFERER_ENFORCE = '1'
  const o_t2 = evaluate_origin({ sfs: 'cross-site', referer: 'https://ads.example-network.com/x', provider: 'Lockr.so', is_trust_redirect: true })
  check('the referer allowlist blocks only once an owner enables it', o_t2.tier2 === true, JSON.stringify(o_t2))
  delete process.env.REWARDS_PROVIDER_REFERER_ENFORCE
  const o_t2_off = evaluate_origin({ sfs: 'cross-site', referer: 'https://ads.example-network.com/x', provider: 'Lockr.so', is_trust_redirect: true })
  check('the referer allowlist is log-only by default', o_t2_off.tier2 === false && o_t2_off.ref_unknown === true, JSON.stringify(o_t2_off))

  // - visitor-facing wording. a block is a block either way; this asserts we only ACCUSE when a probe - \\
  // - actually saw tampering, and otherwise tell the visitor what to do about it.                     - \\
  const verdict_of = (probe_id: string, raw: Record<string, unknown>) => ({
    block      : true,
    reason     : `hard:${probe_id}`,
    score      : 1,
    shadow_mode: false,
    probes     : [{ probe_id, mode: 'hard' as const, triggered: true, score_contrib: 0, raw }],
  })

  check('a missing browser check reads as a retry, not an accusation',
    visitor_err_code(verdict_of('sv-client-attest', { reason: 'no_attestation' })) === 'verify_browser')
  check('a reported webdriver still reads as a bypass',
    visitor_err_code(verdict_of('sv-client-attest', { webdriver: true })) === 'bypass')
  check('an expired session says so instead of accusing',
    visitor_err_code(verdict_of('sv-session-window', { elapsed_ms: 5_000_000, min_ms: 4000, max_ms: 4_200_000 })) === 'session_expired')
  check('a device switch names the device',
    visitor_err_code(verdict_of('sv-header-consistency', { matches: false })) === 'browser_changed')
  check('a network switch names the network',
    visitor_err_code(verdict_of('sv-ip-binding', { has_stored: true })) === 'network_changed')
  check('a pasted callback keeps the bypass panel',
    visitor_err_code(verdict_of('sv-provider-origin', { sfs: 'none' })) === 'bypass')

  server.close()

  console.log(`\n[ - REWARDS SELFTEST - ] ${__pass} passed, ${__fail} failed\n`)
  process.exit(__fail === 0 ? 0 : 1)

}

main().catch(e => {
  console.log('ERROR:', JSON.stringify(e, Object.getOwnPropertyNames(e)))
  process.exit(1)
})
