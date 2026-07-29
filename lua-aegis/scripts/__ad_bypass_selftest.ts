// - BYPASS SUITE for the ad reward funnel — drives the REAL public controllers (no HTTP mock) with   - \\
// - throwaway fixtures. covers the three holes the hardening pass closed: session_token reuse /       - \\
// - splicing, capture-replay of /ads/callback without ever passing /p/N, and the missing rate limits. - \\
// - also pins the fail-closed defaults (=off footgun, inactive reward) and one honest happy path so   - \\
// - the gates can't be "fixed" by breaking the funnel.                                                 - \\
// - run: npx tsx --env-file=.env.local scripts/__ad_bypass_selftest.ts                                  - \\

import { NextRequest, NextResponse }        from 'next/server'
import { get_supabase }                     from '@core/database/supabase'
import { generate_hex_token }               from '@core/integrations/rewards/key_gen'
import * as wire                            from '@core/integrations/rewards/wire_crypto'
import { decrypt_bootstrap }                from '@/lib/bootstrap_crypto'
import { __rl_rwd_start }                   from '@/lib/constants'
import * as reward_session_store            from '@core/security/reward_session_store'
import { handle_bootstrap,
         handle_init,
         handle_start,
         handle_step,
         handle_callback_opaque,
         handle_finish }                    from '@/controller/v3/rewards/v3.rewards_public.controller'
import type { reward_bootstrap_secret,
              reward_start_response,
              reward_finish_response }      from '@/models'

// - the controllers read these at call time. force the local run into the shape the suite assumes:  - \\
// -   TRUSTED_PROXY  → get_client_ip honours our synthetic cf-connecting-ip                          - \\
// -   TURNSTILE off  → /b skips siteverify (dev posture; the prod-unset path is a separate 503 gate) - \\
process.env.TRUSTED_PROXY = 'cloudflare'
delete process.env.TURNSTILE_SECRET_KEY

const __ua       = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const __landing  = 'http://localhost'
// - every checkpoint pass needs the callback to clear sv-time-min + sv-session-window (4s floor) and - \\
// - the step nonce's 2s dispatch floor. one constant so the intent stays obvious.                    - \\
const __watch_ms = 5_000

let pass = 0, fail = 0
function check(name: string, cond: boolean): void {
  if (cond) { pass += 1; console.log(`  ok   ${name}`) }
  else      { fail += 1; console.log(`  FAIL ${name}`) }
}

function sleep(ms: number): Promise<void> {
  return new Promise(res => setTimeout(res, ms))
}

// !!! REQUEST PLUMBING !!! \\

function headers_for(ip: string, extra: Record<string, string> = {}): Record<string, string> {

  return {
    'cf-connecting-ip'  : ip,
    'cf-ipcountry'      : 'US',
    'user-agent'        : __ua,
    'sec-ch-ua'         : '"Chromium";v="124", "Google Chrome";v="124"',
    'sec-ch-ua-mobile'  : '?0',
    'sec-ch-ua-platform': '"Windows"',
    'sec-fetch-site'    : 'cross-site',
    'sec-fetch-mode'    : 'navigate',
    'sec-fetch-dest'    : 'document',
    'sec-fetch-user'    : '?1',
    'accept-language'   : 'en-US,en;q=0.9',
    ...extra,
  }

}

// - httpOnly cookie carrier. the funnel leans on cookies for fingerprint identity + click recovery, - \\
// - so a suite that drops them would exercise a different flow than a browser runs.                 - \\
class cookie_jar {

  private store = new Map<string, string>()

  absorb(res: NextResponse): void {
    for (const c of res.cookies.getAll()) this.store.set(c.name, c.value)
  }

  header(): string {
    return [...this.store.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
  }

}

function enc_request(
  url    : string,
  st     : string,
  payload: unknown,
  tag    : string,
  ip     : string,
  jar   ?: cookie_jar,
): NextRequest {

  const key  = wire.derive_session_key(st)
  const env  = wire.encrypt_payload(payload, key, tag)
  const body = {
    [wire.daily_name('st')]: st,
    [wire.daily_name('b')] : env.b,
    [wire.daily_name('n')] : env.n,
  }
  const extra: Record<string, string> = jar ? { cookie: jar.header() } : {}
  return new NextRequest(`${__landing}${url}`, {
    method : 'POST',
    headers: { 'Content-Type': 'application/json', ...headers_for(ip, extra) },
    body   : JSON.stringify(body),
  })

}

async function dec_response<T>(res: NextResponse, st: string, tag: string): Promise<T | null> {

  const raw = await res.json() as Record<string, string>
  const b   = raw[wire.daily_name('b')]
  const n   = raw[wire.daily_name('n')]
  if (!b || !n) return null
  try {
    return wire.decrypt_payload<T>({ b, n }, wire.derive_session_key(st), tag)
  } catch {
    return null
  }

}

interface api_envelope<T> {
  success ?: boolean
  data    ?: T
  code    ?: string
}

// !!! FUNNEL STEPS !!! \\

async function bootstrap(slug_token: string, ip: string): Promise<{ status: number; st: string | null }> {

  const req = new NextRequest(`${__landing}/api/v3/r/${slug_token}/b`, { headers: headers_for(ip) })
  const res = await handle_bootstrap(req, { slug: slug_token })
  if (res.status !== 200) return { status: res.status, st: null }
  const raw  = await res.json() as Record<string, string>
  const blob = raw[wire.daily_name('d')]
  if (!blob) return { status: res.status, st: null }
  const secret = await decrypt_bootstrap<reward_bootstrap_secret>(blob)
  return { status: res.status, st: secret.session_token }

}

async function init(slug_token: string, st: string, ip: string, jar: cookie_jar): Promise<number> {

  const visitor_id  = generate_hex_token()
  const fingerprint = {
    hash        : visitor_id,
    visitorId   : visitor_id,
    confidence  : 0.9,
    hw_hash     : generate_hex_token(),
    platform    : 'Win32',
    webdriver   : false,
    lies        : [],
    headless    : { score: 0, signals: [] },
    // - no ext_diag / us_diag tells: a clean visitor, so the adblock + userscript gates stay quiet. - \\
    private_mode: { is_private: false, score: 0, signals: [] },
  }
  const req = enc_request(`/api/v3/r/${slug_token}/i`, st, { fingerprint }, wire.TAG_I, ip, jar)
  const res = await handle_init(req, { slug: slug_token })
  jar.absorb(res)
  return res.status

}

async function start(
  slug_token: string,
  st        : string,
  ip        : string,
  jar       : cookie_jar,
): Promise<{ status: number; code: string | null; click_token: string | null }> {

  const req = enc_request(`/api/v3/r/${slug_token}/s`, st, { intent: 'new' }, wire.TAG_S, ip, jar)
  const res = await handle_start(req, { slug: slug_token })
  jar.absorb(res)
  const body = await dec_response<api_envelope<reward_start_response>>(res, st, wire.TAG_S)
  return {
    status     : res.status,
    code       : body?.code ?? null,
    click_token: body?.data?.click_token ?? null,
  }

}

async function step(slug_token: string, idx: number, click_token: string, ip: string, jar: cookie_jar): Promise<number> {

  const req = new NextRequest(`${__landing}/api/v3/r/${slug_token}/p/${idx}?t=${click_token}`, {
    headers: headers_for(ip, { cookie: jar.header() }),
  })
  const res = await handle_step(req, { slug: slug_token, idx: String(idx) })
  jar.absorb(res)
  return res.status

}

async function callback(
  start_token : string,
  finish_token: string,
  ip          : string,
  jar         : cookie_jar,
): Promise<{ status: number; location: string }> {

  const req = new NextRequest(`${__landing}/ads/callback/${start_token}/${finish_token}`, {
    headers: headers_for(ip, { cookie: jar.header() }),
  })
  const res = await handle_callback_opaque(req, { start_token, finish_token })
  jar.absorb(res)
  return { status: res.status, location: res.headers.get('location') ?? '' }

}

async function finish(
  slug_token : string,
  st         : string,
  click_token: string,
  ip         : string,
  jar        : cookie_jar,
): Promise<{ status: number; code: string | null; script_key: string | null }> {

  const req  = enc_request(`/api/v3/r/${slug_token}/f`, st, { click_token }, wire.TAG_F, ip, jar)
  const res  = await handle_finish(req, { slug: slug_token })
  const body = await dec_response<api_envelope<reward_finish_response>>(res, st, wire.TAG_F)
  return {
    status    : res.status,
    code      : body?.code ?? null,
    script_key: body?.data?.script_key ?? null,
  }

}

// !!! FIXTURES !!! \\

interface fixture {
  account    : string
  project    : string
  script     : string
  reward_id  : string
  slug       : string
  slug_token : string
  start_token: string
  checkpoints: { id: string; finish_token: string }[]
}

// - the full honest path up to (not including) /finish. returns the pieces later assertions need. - \\
async function run_to_last_checkpoint(ctx: fixture, ip: string): Promise<{ st: string; jar: cookie_jar; click_token: string }> {

  const jar = new cookie_jar()
  const b   = await bootstrap(ctx.slug_token, ip)
  await init(ctx.slug_token, b.st!, ip, jar)
  const s = await start(ctx.slug_token, b.st!, ip, jar)
  for (let i = 0; i < ctx.checkpoints.length; i++) {
    await step(ctx.slug_token, i + 1, s.click_token!, ip, jar)
    await sleep(__watch_ms)
    await callback(ctx.start_token, ctx.checkpoints[i].finish_token, ip, jar)
  }
  return { st: b.st!, jar, click_token: s.click_token! }

}

async function seed(username: string, checkpoint_count: number, active = true): Promise<fixture> {

  const sb = get_supabase()
  const { data: acct, error } = await sb.from('accounts').insert({ username, plan: 'free' }).select('id').single()
  if (error || !acct) throw new Error('account seed: ' + error?.message)
  const account = acct.id as string
  const { data: proj } = await sb.from('projects').insert({ owner_id: account, name: '__bypass_proj__' }).select('id').single()
  const { data: scr }  = await sb.from('scripts').insert({ project_id: proj!.id, name: '__bypass_script__' }).select('id').single()

  const rewards            = await import('@core/database/dal/rewards')
  const reward_checkpoints = await import('@core/database/dal/reward_checkpoints')

  const slug        = `__bypass_${generate_hex_token().slice(0, 12)}`
  const slug_token  = generate_hex_token()
  const start_token = generate_hex_token()
  const reward      = await rewards.reward_insert({
    owner_id              : account,
    project_id            : proj!.id as string,
    script_id             : scr!.id as string,
    name                  : '__bypass_reward__',
    slug,
    slug_token,
    link                  : `${__landing}/ad-reward/${slug}`,
    start_token,
    reward_duration_s     : 3600,
    allow_extend          : false,
    // - both caps off: this suite asserts the session + dispatch gates, and a per-visitor cap - \\
    // - firing mid-suite would mask them behind a different rejection.                         - \\
    max_keys_per_day      : 0,
    max_hours_ceiling     : 0,
    allow_forget          : false,
    block_vpn             : false,
    block_incognito       : false,
    block_adblock         : false,
    require_dc_oauth2     : false,
    require_discord_server: false,
    require_server_tag    : false,
    discord_server_id     : null,
    discord_server_invite : null,
    fingerprinting        : true,
    blocked_browsers      : [],
    blocked_countries     : [],
    cooldown_s            : 0,
  })
  await rewards.reward_update(reward.id, { active })

  const checkpoints: { id: string; finish_token: string }[] = []
  for (let i = 0; i < checkpoint_count; i++) {
    // - Demo provider: trust-only (no provider-side proof), the exact posture the hardening has to - \\
    // - defend, and it redirects straight back to /ads/callback with no third-party ad hop.         - \\
    const cp = await reward_checkpoints.checkpoint_insert({
      reward_id     : reward.id,
      name          : `cp${i + 1}`,
      url           : 'https://example.com/demo',
      provider      : 'Demo',
      credential_id : null,
      finish_token  : generate_hex_token(),
      anti_bypass   : false,
      provider_token: null,
      provider_flags: {},
    })
    checkpoints.push({ id: cp.id, finish_token: cp.finish_token })
  }

  return {
    account,
    project: proj!.id as string,
    script : scr!.id as string,
    reward_id: reward.id,
    slug,
    slug_token,
    start_token,
    checkpoints,
  }

}

async function cleanup(ctx: fixture): Promise<void> {

  const sb = get_supabase()
  const { data: clicks } = await sb.from('reward_clicks').select('id').eq('reward_id', ctx.reward_id)
  for (const c of clicks ?? []) {
    await sb.from('reward_completions').delete().eq('click_id', (c as { id: string }).id)
  }
  await sb.from('reward_signal_log').delete().eq('reward_id', ctx.reward_id)
  await sb.from('reward_blacklist').delete().eq('reward_id', ctx.reward_id)
  await sb.from('reward_clicks').delete().eq('reward_id', ctx.reward_id)
  await sb.from('reward_checkpoints').delete().eq('reward_id', ctx.reward_id)
  await sb.from('users').delete().eq('project_id', ctx.project)
  await sb.from('rewards').delete().eq('id', ctx.reward_id)
  await sb.from('scripts').delete().eq('project_id', ctx.project)
  await sb.from('projects').delete().eq('id', ctx.project)
  await sb.from('accounts').delete().eq('id', ctx.account)

}

async function click_status(click_token: string): Promise<string | null> {

  const sb = get_supabase()
  const { data } = await sb.from('reward_clicks').select('status').eq('click_token', click_token).maybeSingle()
  return (data as { status?: string } | null)?.status ?? null

}

async function block_reason_for(click_token: string): Promise<string | null> {

  const sb = get_supabase()
  const { data } = await sb.from('reward_signal_log').select('block_reason').eq('click_token', click_token).maybeSingle()
  return (data as { block_reason?: string | null } | null)?.block_reason ?? null

}

async function completion_count(click_token: string): Promise<number> {

  const sb = get_supabase()
  const { data: click } = await sb.from('reward_clicks').select('id').eq('click_token', click_token).maybeSingle()
  if (!click) return 0
  const { count } = await sb
    .from('reward_completions')
    .select('id', { count: 'exact', head: true })
    .eq('click_id', (click as { id: string }).id)
  return count ?? 0

}

// !!! SUITES !!! \\

async function main(): Promise<void> {

  console.log('[ - BYPASS - ] boot')

  const main_ctx  = await seed('__bypass_main__',  1)
  const alt_ctx   = await seed('__bypass_alt__',   1)
  const off_ctx   = await seed('__bypass_off__',   1)
  const dead_ctx  = await seed('__bypass_dead__',  1, false)
  const happy_ctx = await seed('__bypass_happy__', 2)

  try {

    // ============ 1. one captcha solve mints exactly one click row ============ \\
    {
      console.log('[ - BYPASS - ] 1: session_token reuse')
      const ip  = '203.0.113.10'
      const jar = new cookie_jar()
      const b   = await bootstrap(main_ctx.slug_token, ip)
      check('bootstrap issues a session token', b.status === 200 && !!b.st)
      await init(main_ctx.slug_token, b.st!, ip, jar)
      const first  = await start(main_ctx.slug_token, b.st!, ip, jar)
      const second = await start(main_ctx.slug_token, b.st!, ip, jar)
      check('first /s succeeds', first.status === 200 && !!first.click_token)
      check('second /s on the same token is refused', second.status === 403 && second.code === 'SESSION_INVALID')
      await reward_session_store.session_revoke(b.st!)
    }

    // ============ 2. a token minted for one reward cannot be spliced onto another ============ \\
    {
      console.log('[ - BYPASS - ] 2: cross-reward splice')
      const ip  = '203.0.113.20'
      const jar = new cookie_jar()
      const b   = await bootstrap(main_ctx.slug_token, ip)
      await init(alt_ctx.slug_token, b.st!, ip, jar)
      const spliced = await start(alt_ctx.slug_token, b.st!, ip, jar)
      check('spliced /s is refused', spliced.status === 403 && spliced.code === 'SESSION_INVALID')
      await reward_session_store.session_revoke(b.st!)
    }

    // ============ 3. the token is pinned to the solving network ============ \\
    {
      console.log('[ - BYPASS - ] 3: session token from another network')
      const solve_ip = '203.0.113.30'
      const use_ip   = '198.51.100.30'
      const jar      = new cookie_jar()
      const b        = await bootstrap(main_ctx.slug_token, solve_ip)
      await init(main_ctx.slug_token, b.st!, solve_ip, jar)
      const moved = await start(main_ctx.slug_token, b.st!, use_ip, jar)
      check('/s from a different prefix is refused', moved.status === 403 && moved.code === 'SESSION_INVALID')
      await reward_session_store.session_revoke(b.st!)
    }

    // ============ 4. capture-replay: /ads/callback without ever passing /p/N ============ \\
    {
      console.log('[ - BYPASS - ] 4: callback replay with no dispatch record')
      const ip  = '203.0.113.40'
      const jar = new cookie_jar()
      const b   = await bootstrap(main_ctx.slug_token, ip)
      await init(main_ctx.slug_token, b.st!, ip, jar)
      const s = await start(main_ctx.slug_token, b.st!, ip, jar)
      // - wait past the timing probes so the block can only come from the missing dispatch record. - \\
      await sleep(__watch_ms)
      const cb = await callback(main_ctx.start_token, main_ctx.checkpoints[0].finish_token, ip, jar)
      check('replayed callback is bounced to the bypass panel', cb.location.includes('err=bypass'))
      check('block reason is sv-step-issued', await block_reason_for(s.click_token!) === 'hard:sv-step-issued')
      check('click is marked blocked', await click_status(s.click_token!) === 'blocked')
      await reward_session_store.session_revoke(b.st!)
    }

    // ============ 5 + 6. single-use dispatch proof, and an honest refresh must still pass ============ \\
    {
      console.log('[ - BYPASS - ] 5+6: nonce reuse vs honest refresh')
      const ip  = '203.0.113.50'
      const jar = new cookie_jar()
      const b   = await bootstrap(main_ctx.slug_token, ip)
      await init(main_ctx.slug_token, b.st!, ip, jar)
      const s = await start(main_ctx.slug_token, b.st!, ip, jar)
      await step(main_ctx.slug_token, 1, s.click_token!, ip, jar)
      await sleep(__watch_ms)
      const first = await callback(main_ctx.start_token, main_ctx.checkpoints[0].finish_token, ip, jar)
      check('dispatched callback passes', !first.location.includes('err=bypass'))
      check('one completion row recorded', await completion_count(s.click_token!) === 1)

      const refresh = await callback(main_ctx.start_token, main_ctx.checkpoints[0].finish_token, ip, jar)
      check('refresh takes the idempotent replay path', !refresh.location.includes('err=bypass'))
      check('refresh adds no second completion', await completion_count(s.click_token!) === 1)
      check('refresh does not block the click', await click_status(s.click_token!) !== 'blocked')
      await reward_session_store.session_revoke(b.st!)
    }

    // ============ 7. /s is rate limited per IP ============ \\
    {
      console.log('[ - BYPASS - ] 7: /s rate limit')
      const ip = '203.0.113.70'
      let last = 0
      // - unbound tokens: the limiter runs before the session assert, so these cost nothing but the - \\
      // - bucket they are meant to fill.                                                            - \\
      for (let i = 0; i <= __rl_rwd_start.max; i++) {
        const jar = new cookie_jar()
        const r   = await start(main_ctx.slug_token, generate_hex_token() + generate_hex_token(), ip, jar)
        last = r.status
      }
      check(`request ${__rl_rwd_start.max + 1} within the window is 429`, last === 429)
    }

    // ============ 8. REWARDS_USERSCRIPT_DEFENSE=off on a trust-only checkpoint is refused ============ \\
    {
      console.log('[ - BYPASS - ] 8: =off footgun')
      const ip  = '203.0.113.80'
      const jar = new cookie_jar()
      const b   = await bootstrap(off_ctx.slug_token, ip)
      await init(off_ctx.slug_token, b.st!, ip, jar)
      const s = await start(off_ctx.slug_token, b.st!, ip, jar)
      await step(off_ctx.slug_token, 1, s.click_token!, ip, jar)
      await sleep(__watch_ms)
      const prev = process.env.REWARDS_USERSCRIPT_DEFENSE
      process.env.REWARDS_USERSCRIPT_DEFENSE = 'off'
      const cb = await callback(off_ctx.start_token, off_ctx.checkpoints[0].finish_token, ip, jar)
      if (prev === undefined) delete process.env.REWARDS_USERSCRIPT_DEFENSE
      else process.env.REWARDS_USERSCRIPT_DEFENSE = prev
      check('callback is refused, not merely logged', cb.location.includes('err=bypass'))
      check('click is marked blocked', await click_status(s.click_token!) === 'blocked')
      check('no completion row was written', await completion_count(s.click_token!) === 0)
      await reward_session_store.session_revoke(b.st!)
    }

    // ============ 9. a non-primary reward is still served ============ \\
    {
      // - `active` marks the project's PRIMARY reward and a partial unique index allows only one - \\
      // - per project, so it can never mean "enabled". gating visitor delivery on it took 39 of   - \\
      // - 40 production rewards offline. this asserts the link keeps working either way.          - \\
      console.log('[ - BYPASS - ] 9: non-primary reward still serves')
      const ip  = '203.0.113.90'
      const jar = new cookie_jar()
      const b   = await bootstrap(dead_ctx.slug_token, ip)
      check('/b on a non-primary reward is not 404', b.status !== 404)
      const s = await start(dead_ctx.slug_token, generate_hex_token() + generate_hex_token(), ip, jar)
      check('/s on a non-primary reward is not NOT_FOUND', s.code !== 'NOT_FOUND')
    }

    // ============ 10. happy path regression — two checkpoints, honest timing ============ \\
    {
      console.log('[ - BYPASS - ] 10: happy path (this one takes ~40s by design)')
      const ip  = '203.0.113.100'
      const run = await run_to_last_checkpoint(happy_ctx, ip)
      check('both checkpoints recorded', await completion_count(run.click_token) === 2)

      // - the velocity floor is 15s per checkpoint for trust-only rewards. wait it out rather than - \\
      // - lowering it: a suite that tunes the gate it is testing proves nothing.                    - \\
      const sb = get_supabase()
      const { data: row } = await sb.from('reward_clicks').select('started_at').eq('click_token', run.click_token).maybeSingle()
      const started_ms = new Date((row as { started_at: string }).started_at).getTime()
      const need_ms    = started_ms + happy_ctx.checkpoints.length * 15_000 + 1_500 - Date.now()
      if (need_ms > 0) await sleep(need_ms)

      const f = await finish(happy_ctx.slug_token, run.st, run.click_token, ip, run.jar)
      check('key is issued', f.status === 200 && !!f.script_key)
      check('click is completed', await click_status(run.click_token) === 'completed')
      await reward_session_store.session_revoke(run.st)
    }

  } finally {

    for (const ctx of [main_ctx, alt_ctx, off_ctx, dead_ctx, happy_ctx]) {
      await cleanup(ctx).catch(e => console.log('cleanup warn:', (e as Error).message))
    }

  }

  console.log(`\n[ - BYPASS - ] ${pass} passed, ${fail} failed`)
  process.exit(fail === 0 ? 0 : 1)

}

main().catch(e => { console.log('ERROR:', JSON.stringify(e, Object.getOwnPropertyNames(e))); process.exit(1) })
