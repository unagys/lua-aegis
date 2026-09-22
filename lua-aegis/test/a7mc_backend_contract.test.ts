import assert                              from 'node:assert/strict'
import test                                from 'node:test'
import { createECDH, createPublicKey }      from 'node:crypto'
import { readFile }                        from 'node:fs/promises'
import {
  a7mc_error,
  a7mc_parse_init_body,
  a7mc_parse_refresh_body,
  a7mc_parse_start_body,
  a7mc_version_allowed,
}                                          from '@core/auth/a7mc_contract'
import {
  a7mc_get_config,
  a7mc_script_allowed,
}                                          from '@core/auth/a7mc_config'
import { a7mc_b64url, a7mc_encode_body }   from '@core/crypto/a7mc_protocol'
import { a7mc_open, a7mc_seal }            from '@core/crypto/a7mc_seal'
import {
  a7mc_limit,
  a7mc_limit_buckets,
  a7mc_replay_begin,
  a7mc_store_receipt,
  type a7mc_redis_client,
}                                          from '@core/security/a7mc_redis'

const __script_id  = '11111111-1111-4111-8111-111111111111'
const __session_id = '22222222-2222-4222-8222-222222222222'
const __device_id  = '33333333-3333-4333-8333-333333333333'
const __a7mc_rpcs  = [
  'a7mc_register_staged_release',
  'a7mc_init_session',
  'a7mc_activate_session',
  'a7mc_refresh_session',
  'a7mc_reset_device',
] as const

function sql_function(sql: string, name: string): string {

  const __start = sql.indexOf(`create or replace function public.${name}(`)
  const __body  = sql.indexOf('\nas $$', __start)
  const __end   = sql.indexOf('\n$$;', __body)
  assert.ok(__start >= 0 && __body > __start && __end > __body, `missing SQL function ${name}`)
  return sql.slice(__start, __end + 4)

}

function p256_spki(scalar: number): Buffer {

  const __ecdh = createECDH('prime256v1')
  __ecdh.setPrivateKey(Buffer.concat([Buffer.alloc(31), Buffer.from([scalar])]))
  const __point = __ecdh.getPublicKey(undefined, 'uncompressed')
  return createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x  : __point.subarray(1, 33).toString('base64url'),
      y  : __point.subarray(33).toString('base64url'),
    },
    format: 'jwk',
  }).export({ format: 'der', type: 'spki' })

}

test('A7MC operation bodies accept only the locked field count, literals, and encodings', () => {

  const __sign_spki = p256_spki(1).toString('base64')
  const __wrap_spki = p256_spki(2).toString('base64')
  const __hash      = a7mc_b64url(Buffer.alloc(32, 0x11))

  const __init = a7mc_encode_body([
    1, 'a7mc-desktop', '1', __script_id, '1.0.0', 'fixture-build-1', __hash,
    'ecdsa-p256-sha256', __sign_spki, 'ecdh-p256', __wrap_spki, 'claimed',
  ])
  const __start = a7mc_encode_body([
    1, a7mc_b64url(Buffer.alloc(32, 0x12)), __sign_spki, __wrap_spki,
    '1.0.0', 'fixture-build-1', __hash,
  ])
  const __refresh = a7mc_encode_body([
    1, __device_id, '7', a7mc_b64url(Buffer.alloc(32, 0x13)), '1.0.0', 'fixture-build-1',
  ])

  assert.equal(a7mc_parse_init_body(__init).body[3], __script_id)
  assert.equal(a7mc_parse_start_body(__start).body[5], 'fixture-build-1')
  assert.equal(a7mc_parse_refresh_body(__refresh)[2], '7')
  assert.throws(() => a7mc_parse_init_body(a7mc_encode_body([
    1, 'a7mc-desktop', '1', __script_id, '1.0.0', 'fixture-build-1', __hash,
    'ecdsa-p256-sha256', __sign_spki, 'ecdh-p256', __wrap_spki, 'claimed', 'extra',
  ])), /length/)
  assert.throws(() => a7mc_parse_start_body(a7mc_encode_body([
    1, a7mc_b64url(Buffer.alloc(32, 0x12)), __wrap_spki, __wrap_spki,
    '1.0.0', 'fixture build', __hash,
  ])), /build/)
  assert.throws(() => a7mc_parse_refresh_body(a7mc_encode_body([
    1, __device_id.toUpperCase(), '07', a7mc_b64url(Buffer.alloc(32, 0x13)), '1.0.0', 'fixture-build-1',
  ])), /UUID|generation/)

})

test('A7MC error and client-version tables keep the locked status semantics', () => {

  assert.equal(a7mc_error('BAD_REQUEST').spec.status, 400)
  assert.equal(a7mc_error('AUTH_DENIED').spec.status, 401)
  assert.equal(a7mc_error('ENTITLEMENT_FROZEN').spec.status, 403)
  assert.equal(a7mc_error('SEQUENCE_CONFLICT').spec.status, 409)
  assert.equal(a7mc_error('CLIENT_OUTDATED').spec.status, 426)
  assert.deepEqual(a7mc_error('RATE_LIMITED', 90_000).body.slice(1, 4), ['RATE_LIMITED', true, '60000'])
  assert.equal(a7mc_error('AUTH_UNAVAILABLE').spec.retryable, true)
  assert.equal(a7mc_version_allowed('1.0.0', '1.0.0'), true)
  assert.equal(a7mc_version_allowed('1.0.1', '1.0.0'), true)
  assert.equal(a7mc_version_allowed('0.9.9', '1.0.0'), false)

})

test('A7MC runtime config requires the exact host, protocol, flag, and dedicated script allowlist', () => {

  const __saved = {
    enabled: process.env.A7MC_EXTERNAL_AUTH_ENABLED,
    scripts: process.env.A7MC_SCRIPT_ALLOWLIST,
  }
  try {
    process.env.A7MC_EXTERNAL_AUTH_ENABLED = '1'
    process.env.A7MC_SCRIPT_ALLOWLIST      = __script_id
    const __config = a7mc_get_config()
    assert.equal(__config.host, 'ext.luaegis.net')
    assert.equal(__config.protocol, 'a7mc-desktop/1')
    assert.equal(a7mc_script_allowed(__script_id, __config), true)
    assert.equal(a7mc_script_allowed(__session_id, __config), false)
    process.env.A7MC_SCRIPT_ALLOWLIST = `${__script_id},${__script_id}`
    assert.throws(() => a7mc_get_config(), /allowlist/)
  } finally {
    if (__saved.enabled === undefined) delete process.env.A7MC_EXTERNAL_AUTH_ENABLED
    else process.env.A7MC_EXTERNAL_AUTH_ENABLED = __saved.enabled
    if (__saved.scripts === undefined) delete process.env.A7MC_SCRIPT_ALLOWLIST
    else process.env.A7MC_SCRIPT_ALLOWLIST = __saved.scripts
  }

})

test('A7MC database secret sealing authenticates its record context', () => {

  const __root   = Buffer.alloc(32, 0x21)
  const __secret = Buffer.alloc(32, 0x22)
  const __sealed = a7mc_seal(__root, __secret, `a7mc:pre:${__session_id}`)
  assert.deepEqual(a7mc_open(__root, __sealed, `a7mc:pre:${__session_id}`), __secret)
  assert.throws(() => a7mc_open(__root, __sealed, `a7mc:session:${__session_id}`))

  const __tampered = { ...__sealed, tag: Buffer.from(__sealed.tag) }
  __tampered.tag[0] ^= 1
  assert.throws(() => a7mc_open(__root, __tampered, `a7mc:pre:${__session_id}`))

})

test('A7MC Redis controls fail closed and never expose raw subjects in keys', async () => {

  let __args: (string | number)[] = []
  const __client: a7mc_redis_client = {
    async eval(_command, _count, ...args) { __args = args; return 0 },
    async pttl() { return 4_000 },
  }
  const __license = '0123456789abcdef0123456789abcdef'
  const __result  = await a7mc_limit(a7mc_limit_buckets('init', { ip: '203.0.113.8', license: __license }), __client)
  assert.deepEqual(__result, { ok: true, retry_after_ms: 0 })
  assert.equal(__args.some(value => String(value).includes(__license)), false)
  assert.deepEqual(await a7mc_limit(a7mc_limit_buckets('start', { ip: '203.0.113.8', session_id: __session_id }), null), {
    ok: false, unavailable: true, retry_after_ms: 1_000,
  })
  assert.deepEqual(await a7mc_replay_begin('init', a7mc_b64url(Buffer.alloc(32)), Buffer.alloc(32), null), {
    kind: 'unavailable',
  })
  assert.equal(await a7mc_store_receipt(Buffer.alloc(32), Buffer.from('response'), null), false)

  const __race_source = await readFile(new URL('../core/security/a7mc_redis.ts', import.meta.url), 'utf8')
  assert.match(__race_source, /if reserved then/)
  assert.match(__race_source, /existing and existing ~= ARGV\[1\]/)

})

test('migration 147 is additive, ledger-gated, and locks every auth transition', async () => {

  const __sql = await readFile(new URL('../core/database/migrations/147_a7mc_external_auth.sql', import.meta.url), 'utf8')
  for (const __name of [
    'auth_nonce_uses_143',
    'session_terminal_receipts_144',
    'v9_active_session_policy_v2_145',
    'session_terminal_receipts_purge_cron_146',
  ]) assert.match(__sql, new RegExp(__name))
  assert.match(__sql, /supabase_migrations\.schema_migrations/)
  assert.doesNotMatch(__sql, /public\.schema_migrations/)
  assert.match(__sql, /for share/)
  assert.match(__sql, /for update/)
  assert.match(__sql, /a7mc_init_session/)
  assert.match(__sql, /a7mc_register_staged_release/)
  assert.match(__sql, /a7mc_activate_session/)
  assert.match(__sql, /a7mc_refresh_session/)
  assert.match(__sql, /a7mc_reset_device/)
  assert.doesNotMatch(__sql, /^\s*(drop|truncate)\b/im)
  assert.match(__sql, /delete from public\.unused_keys uk[\s\S]*where uk\.key = p_license and uk\.project_id = v_session\.project_id and uk\.script_id = v_session\.script_id/)
  assert.match(__sql, /receipt_request_hash/)
  assert.match(__sql, /receipt_response_bytes/)
  assert.match(__sql, /status\s+text not null default 'staged'/)
  assert.match(__sql, /ciphertext_size\s+bigint not null/)
  assert.match(__sql, /kek_kid\s+text not null/)
  assert.match(__sql, /import_request_id\s+uuid not null unique/)
  assert.match(__sql, /dek_commitment\s+bytea not null/)
  assert.match(__sql, /a7mc_releases_size_check check \(ciphertext_size between 1 and 1048576\)/)
  const __register = sql_function(__sql, 'a7mc_register_staged_release')
  assert.match(__register, /perform 1 from public\.projects p where p\.id = v_project_id for update;/)
  assert.match(__register, /perform 1 from public\.scripts s where s\.project_id = v_project_id for update;/)
  assert.match(__register, /v_project_script_count <> 1/)
  assert.match(__register, /'script_not_dedicated'/)
  assert.match(__register, /v_existing\.kek_kid = p_kek_kid and v_existing\.dek_commitment = p_dek_commitment/)
  assert.match(__register, /'already_staged', v_existing\.id, v_existing\.import_request_id, v_existing\.kek_kid/)
  assert.match(__sql, /grant execute on function public\.a7mc_register_staged_release[\s\S]*to service_role/)
  assert.match(__sql, /grant usage on sequence public\.a7mc_device_audit_id_seq to service_role/)

})

test('migration 147 keeps every A7MC RPC invoker-only and clamps signed leases', async () => {

  const __sql = await readFile(new URL('../core/database/migrations/147_a7mc_external_auth.sql', import.meta.url), 'utf8')
  assert.doesNotMatch(__sql, /\bsecurity\s+definer\b/i)
  assert.equal(__sql.match(/\bsecurity\s+invoker\b/gi)?.length, __a7mc_rpcs.length)
  assert.equal(__sql.match(/set\s+search_path\s*=\s*''/gi)?.length, __a7mc_rpcs.length)

  for (const __name of __a7mc_rpcs) {
    const __function = sql_function(__sql, __name)
    assert.match(__function, /language\s+plpgsql\s+security\s+invoker\s+set\s+search_path\s*=\s*''\s+as\s+\$\$/i)
    assert.match(__sql, new RegExp(`revoke all on function public\\.${__name}\\([^;]+\\) from public, anon, authenticated, service_role;`))
    assert.match(__sql, new RegExp(`grant execute on function public\\.${__name}\\([^;]+\\) to service_role;`))
  }

  assert.equal(__sql.match(/extensions\.digest\(/g)?.length, 2)
  assert.doesNotMatch(__sql.replaceAll('extensions.digest(', ''), /\bdigest\s*\(/)

  const __activate = sql_function(__sql, 'a7mc_activate_session')
  const __refresh  = sql_function(__sql, 'a7mc_refresh_session')
  for (const __function of [__activate, __refresh]) {
    assert.match(__function, /p_lease_expires_at > clock_timestamp\(\) \+ interval '90 seconds'/)
    assert.match(__function, /p_receipt_expires_at is distinct from p_lease_expires_at/)
  }

  const __lock_index       = __refresh.indexOf('for update;')
  const __old_expiry_index = __refresh.indexOf('v_session.lease_expires_at <= clock_timestamp()', __lock_index)
  const __mutation_index   = __refresh.indexOf('update public.a7mc_sessions s', __old_expiry_index)
  assert.ok(__lock_index >= 0 && __old_expiry_index > __lock_index && __mutation_index > __old_expiry_index)

})

test('legacy auth gains a frozen denial before session creation without changing success framing', async () => {

  const [__v8, __v9] = await Promise.all([
    readFile(new URL('../controller/v8/v8.auth_init.controller.ts', import.meta.url), 'utf8'),
    readFile(new URL('../controller/v9/v9.auth_init.controller.ts', import.meta.url), 'utf8'),
  ])
  for (const __source of [__v8, __v9]) {
    const __key    = __source.indexOf('const key_row = resolved.result')
    const __frozen = __source.indexOf("key_row.status === 'frozen'", __key)
    const __create = __source.indexOf('session_store.session_create', __key)
    assert.ok(__key >= 0 && __frozen > __key && __create > __frozen)
  }
  assert.match(__v8, /Key Blacklisted, Reason:/)
  assert.match(__v8, /new NextResponse\('! Key Frozen\.', \{ status: 403/)
  assert.match(__v8, /new NextResponse\('! Key Expired\.', \{ status: 403/)
  assert.match(__v8, /ak1\.ak1_encrypt\(JSON\.stringify\(payload\), k\)/)
  assert.match(__v9, /v9_user_kick\('key_banned'/)
  assert.match(__v9, /reason: 'key_frozen'/)
  assert.match(__v9, /v9_user_kick\('key_expired'/)
  assert.match(__v9, /return v9\.seal_v9_response\(payload, k, envelope_key, hdrs\)/)

})

test('ext host isolation, scoped reset, and deployment templates preserve the locked boundary', async () => {

  const [__middleware, __reset, __nginx, __ecosystem, __import, __ssh_gate, __authorized_key, __preflight] = await Promise.all([
    readFile(new URL('../middleware.ts', import.meta.url), 'utf8'),
    readFile(new URL('../controller/v3/projects/v3.user_lookup.controller.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../deploy/nginx/ext.luaegis.net.conf.template', import.meta.url), 'utf8'),
    readFile(new URL('../../ecosystem.config.js', import.meta.url), 'utf8'),
    readFile(new URL('../../deploy/a7mc-import-release.template', import.meta.url), 'utf8'),
    readFile(new URL('../../deploy/a7mc-import-ssh-gate.template', import.meta.url), 'utf8'),
    readFile(new URL('../../deploy/a7mc-import-authorized-key.options.template', import.meta.url), 'utf8'),
    readFile(new URL('../scripts/a7mc_preflight.ts', import.meta.url), 'utf8'),
  ])
  assert.match(__middleware, /__HOST_EXT\s+= 'ext\.luaegis\.net'/)
  assert.match(__middleware, /__a7mc_header !== 'a7mc-desktop\/1'/)
  assert.match(__middleware, /req\.method !== 'POST'/)
  assert.match(__middleware, /return a7mc_response_headers\(__finalize\(NextResponse\.next\(\)\)\)/)
  assert.match(__middleware, /const __NO_STORE = 'no-store, private'/)
  assert.match(__reset, /__scope_body\.scope === 'a7mc-desktop'/)
  assert.match(__reset, /Object\.keys\(__scope_body\)\.length === 3/)
  assert.match(__reset, /Invalid reset scope/)
  assert.ok(__reset.indexOf('a7mc_reset_device') < __reset.indexOf('user_set_fingerprint', __reset.indexOf('__a7mc_scope')))
  assert.match(__nginx, /server_name ext\.luaegis\.net;/)
  const __http_sink = __nginx.match(/server \{\s+listen 80;[\s\S]*?\n\}/)?.[0]
  assert.ok(__http_sink)
  assert.match(__http_sink, /listen \[::\]:80;/)
  assert.match(__http_sink, /server_name ext\.luaegis\.net;/)
  assert.match(__http_sink, /Cache-Control "no-store" always;/)
  assert.match(__http_sink, /CDN-Cache-Control "no-store" always;/)
  assert.match(__http_sink, /Cloudflare-CDN-Cache-Control "no-store" always;/)
  assert.match(__http_sink, /set \$a7mc_empty "";/)
  assert.match(__http_sink, /return 404 \$a7mc_empty;/)
  assert.doesNotMatch(__http_sink, /proxy_pass|Access-Control-Allow|return 30[1278]/)
  assert.match(__nginx, /ssl_early_data\s+off;/)
  assert.match(__nginx, /if \(\$http_host != "ext\.luaegis\.net"\)/)
  assert.match(__nginx, /client_max_body_size 48k;/)
  assert.doesNotMatch(__nginx, /Access-Control-Allow-Origin\s+["'*]/)
  assert.doesNotMatch(__nginx, /return 30[1278]/)
  assert.match(__nginx, /if \(\$http_authorization != ""\)/)
  assert.match(__nginx, /X-A7MC-Session \$http_x_a7mc_session/)
  assert.match(__nginx, /location ~ "\^\/api\/v9\/auth\/start\//)
  assert.doesNotMatch(__nginx, /return 40[45] "";/)
  assert.equal([...__nginx.matchAll(/proxy_hide_header Cache-Control;/g)].length, 5)
  assert.equal([...__nginx.matchAll(/proxy_hide_header CDN-Cache-Control;/g)].length, 5)
  assert.equal([...__nginx.matchAll(/proxy_hide_header Cloudflare-CDN-Cache-Control;/g)].length, 5)
  assert.match(__ecosystem, /\/var\/www\/lua-aegis-ext\/current\/lua-aegis/)
  assert.match(__ecosystem, /uid\s+: 'lua-aegis-ext'/)
  assert.match(__ecosystem, /gid\s+: 'lua-aegis-ext'/)
  assert.match(__ecosystem, /A7MC_SCRIPT_ALLOWLIST\s+: process\.env\.A7MC_SCRIPT_ALLOWLIST/)
  assert.match(__ecosystem, /A7MC_ROOT_KEK_FILE/)
  assert.doesNotMatch(__ecosystem, /A7MC_ROOT_KEK_B64/)
  assert.match(__import, /id -un.*lua-aegis-ext-import/)
  assert.match(__import, /\[ ! -L "\$__env_file" \]/)
  assert.match(__import, /stat -c '%U:%G:%a'.*root:lua-aegis-ext:640/)
  assert.match(__import, /a7mc_release_import\.ts.*--commit --frame-fd 0/s)
  assert.match(__import, /cd "\$__app_root"\nexec /)
  assert.doesNotMatch(__import, /A7MC_ROOT_KEK_B64|A7MC_SIGNING_ACTIVE_PRIVATE_KEY_B64/)
  assert.match(__ssh_gate, /SSH_ORIGINAL_COMMAND/)
  assert.match(__ssh_gate, /\/opt\/lua-aegis-ext\/bin\/a7mc-import-release --commit --frame-fd 0/)
  assert.match(__authorized_key, /^restrict,command="\/opt\/lua-aegis-ext\/bin\/a7mc-import-ssh-gate" ssh-ed25519 /)
  assert.match(__preflight, /if \(!__redis\) throw new Error\('A7MC Redis is required'\)/)
  assert.match(__preflight, /await __redis\.ping\(\) !== 'PONG'/)
  assert.match(__preflight, /await __redis\.quit\(\)/)

})

test('A7MC receipt retries revalidate the database state before returning cached bytes', async () => {

  const __controller = await readFile(new URL('../controller/v9/v9.a7mc.controller.ts', import.meta.url), 'utf8')
  const __replay     = __controller.slice(
    __controller.indexOf('async function replay_response'),
    __controller.indexOf('function private_scalar'),
  )
  assert.match(__replay, /__replay\.kind === 'retry'[\s\S]*a7mc_dal\.a7mc_session_by_receipt/)
  assert.match(__replay, /response_from_receipt\(__row, op\)/)
  assert.doesNotMatch(__replay, /kind === 'retry'\) return \{ state: 'response'/)

})
