// - loader e2e selftest: drives a REAL v9 session over HTTP (auth_init -> auth_start -> heartbeat)   - \\
// - carrying the exact game-kick payload the new loader emits, then reads the kick back through the   - \\
// - authenticated script-analytics API. proves the whole chain: wire crypto, envelope, nonce, redis,  - \\
// - aggregation, and the dashboard response the UI renders.                                            - \\
// -                                                                                                     - \\
// - the fixture (account / project / script / whitelist key) is created here and deleted at the end by   - \\
// - the exact ids captured at insert time — no unscoped delete ever runs.                                 - \\
// -                                                                                                        - \\
// - usage: npm run loader-e2e            (needs the dev server on E2E_BASE_URL, default localhost:3000)      - \\
// -        npm run loader-e2e -- --keep  (leave the fixture alive so the dashboard can be eyeballed)          - \\

import { createHmac, createHash, randomBytes } from 'node:crypto'
import { get_supabase }      from '@core/database/supabase'
import { hash_password }     from '@core/crypto/password'
import * as ak1              from '@core/crypto/ak1'
import * as envelope         from '@core/crypto/envelope'
import * as exec_log         from '@core/cache/exec_log'
import __allowed_executors   from '@/models/executor-fingerprint/allowed.json'

const __base_url    = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const __bs_secret   = process.env.BOOTSTRAP_SECRET ?? 'lua-aegis-dev-bootstrap'
const __email       = 'e2e.loader@luaegis.dev'
const __username    = 'e2e_loader'
const __password    = 'LuaAegisE2E!2026'
const __place_id    = 606849621
const __place_name  = 'Jailbreak'
const __kick_text   = 'AFK for too long — rejoin to keep playing'
const __kick_code   = '267'

// - --keep leaves the fixture in place for a manual/browser pass; the next run cleans it up first. - \\
const __keep        = process.argv.includes('--keep')

/**
 * @description block fixture writes and cleanup in production, and require explicit confirmation
 *   that a database backup exists before this destructive integration test starts.
 * @returns {void}
 */
function assert_safe_database(): void {

  if (process.env.NODE_ENV === 'production') {
    throw new Error('destructive database selftest blocked in production')
  }
  if (process.env.E2E_DB_BACKUP_CONFIRMED !== '1') {
    throw new Error('database backup confirmation required: run npm run db:backup, then set E2E_DB_BACKUP_CONFIRMED=1')
  }

}

// - the loader sends its executor fingerprint as a header; take the first allowlisted one so this - \\
// - stays correct if the allowlist is edited.                                                      - \\
const __fp_header   = (__allowed_executors as { executors: { header: string }[] }).executors[0].header

interface fixture {
  account_id: string
  project_id: string
  script_id : string
  user_id   : string
  user_key  : string
  // - true when the account already existed (E2E_OWNER_EMAIL): teardown must leave it alone. - \\
  borrowed  : boolean
}

interface loader_session_result {
  session_id : string
  session_key: string
  headers    : Record<string, string>
}

/**
 * @description random alphanumeric key of the length the auth gate expects (32).
 * @returns {string}
 */
function make_key(): string {

  const __alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
  const __bytes    = randomBytes(32)
  let   __out      = ''
  for (const __b of __bytes) __out += __alphabet[__b % __alphabet.length]
  return __out

}

/**
 * @description wrap a request body the way the loader does: envelope-seal, then AK1-encrypt.
 * @param {unknown} body
 * @param {string} envelope_key
 * @param {string} ak1_key
 * @returns {string} - the `t` query parameter value
 */
function seal(body: unknown, envelope_key: string, ak1_key: string): string {

  return ak1.ak1_encrypt(envelope.seal_v9(body, envelope_key), ak1_key)

}

/**
 * @description unwrap a v9 response the way the loader does: AK1-decrypt, then envelope-open.
 * @param {string} wire
 * @param {string} envelope_key
 * @param {string} ak1_key
 * @returns {Record<string, unknown>}
 */
function open(wire: string, envelope_key: string, ak1_key: string): Record<string, unknown> {

  const __plain = ak1.ak1_decrypt(wire.trim(), ak1_key)
  if (__plain === null) throw new Error('ak1 decrypt failed')
  const __opened = envelope.open_v9<Record<string, unknown>>(__plain, envelope_key)
  if (!__opened.ok) throw new Error(`envelope open failed: ${__opened.reason}`)
  return __opened.body

}

/**
 * @description create the throwaway account / project / script / whitelist key this test runs against.
 * @returns {Promise<fixture>}
 */
async function provision(): Promise<fixture> {

  const sb = get_supabase()

  // - E2E_OWNER_EMAIL borrows an existing account (handy when a browser is already signed into it). - \\
  // - the fixture project still gets created + removed; the borrowed account is never touched.       - \\
  const __borrow_email = process.env.E2E_OWNER_EMAIL ?? ''
  let   __account_id   : string
  let   __borrowed     = false

  if (__borrow_email) {
    const { data: owner } = await sb.from('accounts').select('id').eq('email', __borrow_email).maybeSingle()
    if (!owner?.id) throw new Error(`E2E_OWNER_EMAIL account not found: ${__borrow_email}`)
    __account_id = owner.id as string
    __borrowed   = true
  } else {
    // - idempotent: a previous aborted run may have left the account behind. - \\
    const { data: prior } = await sb.from('accounts').select('id').eq('email', __email).maybeSingle()
    if (prior?.id) await teardown({ account_id: prior.id as string, borrowed: false } as fixture)

    const password_hash = await hash_password(__password)
    const { data: acct, error: e_acct } = await sb.from('accounts')
      .insert({ username: __username, email: __email, password_hash, email_verified: true, plan: 'max' })
      .select('id').single()
    if (e_acct || !acct) throw new Error(`account insert failed: ${e_acct?.message}`)
    __account_id = acct.id as string
  }

  const { data: proj, error: e_proj } = await sb.from('projects')
    .insert({ owner_id: __account_id, name: 'E2E Loader Project' }).select('id').single()
  if (e_proj || !proj) throw new Error(`project insert failed: ${e_proj?.message}`)

  const { data: scr, error: e_scr } = await sb.from('scripts')
    .insert({ project_id: proj.id, name: 'E2E Loader Script', status: 'active', heartbeat: true }).select('id').single()
  if (e_scr || !scr) throw new Error(`script insert failed: ${e_scr?.message}`)

  const __key = make_key()
  const { data: usr, error: e_usr } = await sb.from('users')
    .insert({ project_id: proj.id, script_id: scr.id, user_key: __key, status: 'no_hwid' })
    .select('id').single()
  if (e_usr || !usr) throw new Error(`user insert failed: ${e_usr?.message}`)

  console.log(`[ - LOADER_E2E - ] fixture ready · script=${scr.id} key=${__key.slice(0, 8)}…`)
  return { account_id: __account_id, project_id: proj.id, script_id: scr.id, user_id: usr.id, user_key: __key, borrowed: __borrowed }

}

/**
 * @description delete the fixture by the exact ids captured at insert time. every delete is id-scoped,
 *   and a borrowed owner account is left untouched.
 * @param {fixture} fx
 * @returns {Promise<void>}
 */
async function teardown(fx: fixture): Promise<void> {

  assert_safe_database()

  const sb = get_supabase()

  // - only the project this run created; a borrowed account may own unrelated projects. - \\
  const __pids: string[] = fx.project_id
    ? [fx.project_id]
    : ((await sb.from('projects').select('id').eq('owner_id', fx.account_id)).data ?? []).map(p => p.id as string)

  for (const pid of __pids) {
    await sb.from('sessions').delete().eq('project_id', pid)
    await sb.from('activity').delete().eq('project_id', pid)
    await sb.from('users').delete().eq('project_id', pid)
    await sb.from('scripts').delete().eq('project_id', pid)
    await sb.from('projects').delete().eq('id', pid)
  }
  if (!fx.borrowed) await sb.from('accounts').delete().eq('id', fx.account_id)

}

/**
 * @description run the v9 handshake and report one game kick over the heartbeat, exactly as the loader does.
 * @param {fixture} fx
 * @returns {Promise<loader_session_result>} - session material needed for lifecycle checks
 */
async function run_loader_session(fx: fixture): Promise<loader_session_result> {

  const __fp          = randomBytes(24).toString('hex')
  const __headers     = { [__fp_header]: __fp }
  const __init_env_key = createHmac('sha256', __bs_secret).update('bsdata-master-v1').digest('hex')

  // - step 1: /v9/auth/init - \\
  const __init_body = {
    p : `${fx.script_id}|${__place_id}`,
    v : '100',
    lv: Math.floor(Date.now() / 1000),
    d : 'AegisE2E',
    r : 'ID',
    u : 'E2ERunner',
    j : randomBytes(16).toString('hex'),
    ru: '1120394857',
  }
  const __init_url = `${__base_url}/api/v9/auth/init?t=${encodeURIComponent(seal(__init_body, __init_env_key, fx.user_key))}&k=${fx.user_key}`
  const __init_res = await fetch(__init_url, { headers: __headers })
  const __init_txt = await __init_res.text()
  if (__init_res.status !== 200) throw new Error(`/v9/auth/init ${__init_res.status}: ${__init_txt.slice(0, 120)}`)

  const __init = open(__init_txt, __init_env_key, fx.user_key)
  const __session_id  = String(__init.__session_token ?? '')
  const __session_key = String(__init.__envelope_key ?? '')
  if (!__session_id || !__session_key) throw new Error('init response missing session material')
  console.log(`[ - LOADER_E2E - ] init ok · session=${__session_id.slice(0, 8)}… script=${String(__init.__script_name ?? '')}`)

  // - step 2: /v9/auth/start — bsdata verifiers prove the bootstrap was server-rendered. - \\
  const __seed  = 12345
  const __md5   = createHash('md5').update(__bs_secret + (__seed >>> 0)).digest('hex')
  const __start_body = {
    sd: __seed,
    va: parseInt(__md5.slice(0, 8), 16) >>> 0,
    vb: parseInt(__md5.slice(8, 16), 16) >>> 0,
  }
  const __session_info = ak1.ak1_encrypt(JSON.stringify({
    executor: 'AegisE2E', uid: '1120394857', device: 'Windows', region: 'ID', pid: __place_id,
  }), fx.user_key)
  const __start_url = `${__base_url}/api/v9/auth/start/${__session_id}?t=${encodeURIComponent(seal(__start_body, __session_key, fx.user_key))}&i=${encodeURIComponent(__session_info)}`
  const __start_res = await fetch(__start_url, { headers: __headers })
  const __start_txt = await __start_res.text()
  if (__start_res.status !== 200) throw new Error(`/v9/auth/start ${__start_res.status}: ${__start_txt.slice(0, 120)}`)
  open(__start_txt, __session_key, fx.user_key)
  console.log('[ - LOADER_E2E - ] start ok · session active')

  const __replay_res = await fetch(__start_url, { headers: __headers })
  if (__replay_res.status === 200) throw new Error('/v9/auth/start accepted a second activation')
  console.log(`[ - LOADER_E2E - ] repeated start rejected · status=${__replay_res.status}`)

  // - step 3: /v9/heartbeat carrying the kick report — byte-identical to what kick_report sends. - \\
  const __beat_body = {
    hwid: randomBytes(32).toString('hex'),
    k   : [
      { p: __place_id, n: __place_name, m: __kick_text, c: __kick_code, b: 's' },
      { p: __place_id, n: __place_name, m: __kick_text, c: __kick_code, b: 's' },
      { p: 292439477, n: 'Phantom Forces', m: 'You were kicked for exploiting', c: '268', b: 'c' },
    ],
  }
  const __beat_url = `${__base_url}/api/v9/heartbeat?session_id=${__session_id}&t=${encodeURIComponent(seal(__beat_body, __session_key, fx.user_key))}`
  const __beat_res = await fetch(__beat_url, { headers: __headers })
  const __beat_txt = await __beat_res.text()
  if (__beat_res.status !== 200) throw new Error(`/v9/heartbeat ${__beat_res.status}: ${__beat_txt.slice(0, 120)}`)
  open(__beat_txt, __session_key, fx.user_key)
  console.log('[ - LOADER_E2E - ] heartbeat ok · 3 kicks reported')

  return { session_id: __session_id, session_key: __session_key, headers: __headers }

}

/**
 * @description populate the bootstrap cache, disable the script through its authenticated API, and
 *   prove cached bootstrap, fresh init, and an existing heartbeat all fail closed.
 * @param {fixture} fx
 * @param {loader_session_result} session
 * @returns {Promise<void>}
 */
async function assert_disabled_enforcement(fx: fixture, session: loader_session_result): Promise<void> {

  if (fx.borrowed) {
    console.log('[ - LOADER_E2E - ] borrowed owner: skipping authenticated disable assertion')
    return
  }

  const __loader_url = `${__base_url}/scripts/v4/loaders/${fx.script_id}.lua`
  const __before     = await fetch(__loader_url)
  if (__before.status !== 200) throw new Error(`active loader precondition failed: ${__before.status}`)

  const __login = await fetch(`${__base_url}/api/v3/auth/sign-in`, {
    method : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body   : JSON.stringify({ email: __email, password: __password }),
  })
  if (__login.status !== 200) throw new Error(`disable sign-in failed: ${__login.status}`)

  const __cookies = __login.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
  const __csrf    = __login.headers.get('x-csrf-token') ?? ''
  if (!__cookies || !__csrf) throw new Error('disable sign-in returned incomplete auth material')

  const __patch = await fetch(`${__base_url}/api/v3/projects/${fx.project_id}/scripts/${fx.script_id}`, {
    method : 'PATCH',
    headers: { cookie: __cookies, 'content-type': 'application/json', 'x-csrf-token': __csrf },
    body   : JSON.stringify({ status: 'inactive' }),
  })
  if (__patch.status !== 200) throw new Error(`disable patch failed: ${__patch.status} ${(await __patch.text()).slice(0, 120)}`)

  const __cached_loader = await fetch(__loader_url)
  if (__cached_loader.status !== 403) throw new Error(`disabled cached loader returned ${__cached_loader.status}`)

  const __init_env_key = createHmac('sha256', __bs_secret).update('bsdata-master-v1').digest('hex')
  const __init_body = {
    p : `${fx.script_id}|${__place_id}`,
    v : '100',
    lv: Math.floor(Date.now() / 1000),
  }
  const __init_url = `${__base_url}/api/v9/auth/init?t=${encodeURIComponent(seal(__init_body, __init_env_key, fx.user_key))}&k=${fx.user_key}`
  const __init_res = await fetch(__init_url, { headers: session.headers })
  if (__init_res.status !== 403 || !(await __init_res.text()).includes('Script Disabled')) {
    throw new Error(`disabled init did not return Script Disabled (${__init_res.status})`)
  }

  const __beat_body = { hwid: randomBytes(32).toString('hex') }
  const __beat_url  = `${__base_url}/api/v9/heartbeat?session_id=${session.session_id}&t=${encodeURIComponent(seal(__beat_body, session.session_key, fx.user_key))}`
  const __beat_res  = await fetch(__beat_url, { headers: session.headers })
  if (__beat_res.status !== 403 || !(await __beat_res.text()).includes('Script Disabled')) {
    throw new Error(`disabled heartbeat did not return Script Disabled (${__beat_res.status})`)
  }

  console.log('[ - LOADER_E2E - ] disabled script blocked cached loader, fresh init, and live heartbeat')

}

/**
 * @description sign in as the fixture owner and read the script-analytics response the dashboard renders.
 * @param {fixture} fx
 * @returns {Promise<Record<string, unknown>>}
 */
async function read_analytics(fx: fixture): Promise<Record<string, unknown>> {

  // - a borrowed owner has an unknown password, so the API assertion is skipped; the browser pass - \\
  // - covers the rendered result instead.                                                          - \\
  if (fx.borrowed) return {}

  const __login = await fetch(`${__base_url}/api/v3/auth/sign-in`, {
    method : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body   : JSON.stringify({ email: __email, password: __password }),
  })
  if (__login.status !== 200) throw new Error(`sign-in ${__login.status}: ${(await __login.text()).slice(0, 160)}`)

  const __cookies = __login.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
  if (!__cookies) throw new Error('sign-in returned no cookies')

  const __url = `${__base_url}/api/v3/projects/${fx.project_id}/scripts/${fx.script_id}/analytics?days=7`
  const __res = await fetch(__url, { headers: { cookie: __cookies } })
  const __txt = await __res.text()
  if (__res.status !== 200) throw new Error(`analytics ${__res.status}: ${__txt.slice(0, 200)}`)

  const __json = JSON.parse(__txt)
  if (__json.success !== true) throw new Error(`analytics envelope not ok: ${__txt.slice(0, 200)}`)
  return __json.data as Record<string, unknown>

}

/**
 * @description full run: provision, drive the loader session, assert the kick surfaces, clean up.
 * @returns {Promise<void>}
 */
async function main(): Promise<void> {

  assert_safe_database()

  let __fx: fixture | null = null

  try {
    __fx = await provision()
    const __session = await run_loader_session(__fx)

    // - the beat records fire-and-forget; give redis a moment before reading back. - \\
    await new Promise(r => setTimeout(r, 600))

    const __raw = await exec_log.read_game_kicks(__fx.script_id, 7)
    if (__raw.length !== 3) throw new Error(`redis: expected 3 kicks, got ${__raw.length}`)
    console.log(`[ - LOADER_E2E - ] redis holds ${__raw.length} kicks for this script`)

    const __data  = await read_analytics(__fx)
    if (__fx.borrowed) {
      console.log('[ - LOADER_E2E - ] borrowed owner: skipping the API assertion (browser pass covers the render)')
      return
    }
    const __kicks = __data.kicks as { rows: Array<Record<string, unknown>>; total: number } | undefined
    if (!__kicks || !Array.isArray(__kicks.rows)) throw new Error('analytics response carries no kicks block')

    console.log('[ - LOADER_E2E - ] analytics kick rows:')
    for (const __row of __kicks.rows) {
      console.log(`  ${__row.kicked_by} · ${__row.place_name} (${__row.place_id}) · code=${__row.error_code} · x${__row.total} · ${String(__row.message).slice(0, 44)}`)
    }

    const __top = __kicks.rows[0]
    if (!__top)                             throw new Error('no kick rows in the analytics response')
    if (__top.total     !== 2)              throw new Error(`top row should be the repeated kick (total=2), got ${__top.total}`)
    if (__top.message   !== __kick_text)    throw new Error('top row message mismatch')
    if (__top.error_code !== __kick_code)   throw new Error(`error code mismatch: ${__top.error_code}`)
    if (__top.kicked_by !== 'server')       throw new Error(`origin mismatch: ${__top.kicked_by}`)
    if (__top.place_id  !== __place_id)     throw new Error(`place id mismatch: ${__top.place_id}`)
    if (__top.place_name !== __place_name)  throw new Error(`place name mismatch: ${__top.place_name}`)

    const __client = __kicks.rows.find(r => r.kicked_by === 'client')
    if (!__client)                          throw new Error('client-origin kick missing from the leaderboard')
    if (typeof __top.place_icon !== 'string') throw new Error('place icon field missing')

    await assert_disabled_enforcement(__fx, __session)

    console.log(`[ - LOADER_E2E - ] place icon resolved: ${String(__top.place_icon || '(empty — thumbnail api unreachable)').slice(0, 72)}`)
    console.log('[ - LOADER_E2E - ] all checks passed')

  } finally {
    if (__fx) {
      if (__keep) {
        console.log('[ - LOADER_E2E - ] fixture KEPT for inspection:')
        console.log(`  url     : ${__base_url}/scripts/${__fx.script_id}/analytics`)
        console.log(`  email   : ${__email}`)
        console.log(`  password: ${__password}`)
      } else {
        await teardown(__fx).catch(e => console.log(`[ - LOADER_E2E - ] teardown warning: ${(e as Error).message}`))
        console.log('[ - LOADER_E2E - ] fixture removed')
      }
    }
  }

  process.exit(0)

}

main().catch(err => {

  console.error(`[ - LOADER_E2E - ] FAILED: ${(err as Error).message}`)
  process.exit(1)

})
