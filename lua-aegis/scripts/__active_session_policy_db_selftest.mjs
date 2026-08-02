import assert                       from 'node:assert/strict'
import { readFile }                 from 'node:fs/promises'
import { fileURLToPath }            from 'node:url'
import { dirname, join }            from 'node:path'
import pg                           from 'pg'

const { Client } = pg

const __database_url = process.env.ACTIVE_SESSION_POLICY_TEST_DATABASE_URL ?? ''
const __approved     = process.env.ACTIVE_SESSION_POLICY_TEST_APPROVED === '1'
const __root         = join(dirname(fileURLToPath(import.meta.url)), '..')
const __migrations   = [
  join(__root, 'core/database/migrations/137_v9_active_session_policy.sql'),
  join(__root, 'core/database/migrations/139_v9_active_session_bulk_user_targets.sql'),
  join(__root, 'core/database/migrations/140_v9_check_active_session_policy.sql'),
  join(__root, 'core/database/migrations/141_user_delete_session_fence.sql'),
]

const __project_id = '11111111-1111-4111-8111-111111111111'
const __script_id  = '22222222-2222-4222-8222-222222222222'
const __user_id    = '33333333-3333-4333-8333-333333333333'
const __session_id = 'policy-session-0001'

if (!__approved || !__database_url) {
  throw new Error('active-session policy self-test requires an explicitly approved isolated database URL')
}
if (process.env.NODE_ENV === 'production') {
  throw new Error('destructive database self-test blocked in production')
}

const __configured_database = new URL(__database_url).pathname.slice(1)
if (!/^aegis_policy_test(?:_[a-z0-9_]+)?$/i.test(__configured_database)) {
  throw new Error('active-session policy self-test refuses a database without the aegis_policy_test prefix')
}

function __client() {

  return new Client({ connectionString: __database_url })

}

async function __expect_role_denied(client, role) {

  await client.query(`set role ${role}`)
  try {
    await assert.rejects(
      client.query('select * from public.v9_refresh_active_session_policy($1, $2, $3)', [
        __session_id,
        __project_id,
        150,
      ]),
      error => error?.code === '42501',
    )
    await assert.rejects(
      client.query('select * from public.v9_check_active_session_policy($1, $2)', [
        __session_id,
        __project_id,
      ]),
      error => error?.code === '42501',
    )
    await assert.rejects(
      client.query('select * from public.v9_active_sessions_for_users(array[$1]::uuid[], $2)', [
        __user_id,
        __project_id,
      ]),
      error => error?.code === '42501',
    )
    await assert.rejects(
      client.query('select * from public.user_delete_with_session_expiry($1, $2)', [
        __user_id,
        __project_id,
      ]),
      error => error?.code === '42501',
    )
  } finally {
    await client.query('reset role')
  }

}

async function __seed_authority(client, options = {}) {

  const {
    auth_kind    = 'claimed',
    expires_at   = null,
    ffa_mode     = false,
    frozen_at    = null,
    key_expire   = null,
    metadata     = {},
    protocol     = 'v9',
    script_status= 'active',
    started      = true,
    user_status  = 'active',
    with_user    = true,
  } = options

  await client.query('truncate table public.sessions, public.users, public.scripts')
  const now = Number((await client.query("select floor(extract(epoch from clock_timestamp()))::bigint as now")).rows[0].now)
  await client.query(
    'insert into public.scripts(id, project_id, status, ffa_mode) values($1, $2, $3, $4)',
    [__script_id, __project_id, script_status, ffa_mode],
  )
  if (with_user) {
    await client.query(
      'insert into public.users(id, project_id, status, frozen_at, key_expire) values($1, $2, $3, $4, $5)',
      [__user_id, __project_id, user_status, frozen_at, key_expire],
    )
  }
  await client.query(
    `insert into public.sessions(
       session_id, user_id, script_id, project_id, started, expires_at,
       protocol_version, metadata, created_at, auth_kind
     ) values($1, $2, $3, $4, $5, $6, $7, $8::jsonb, clock_timestamp(), $9)`,
    [
      __session_id,
      auth_kind === 'ffa' || !with_user ? null : __user_id,
      __script_id,
      __project_id,
      started,
      expires_at ?? now + 600,
      protocol,
      JSON.stringify(metadata),
      auth_kind,
    ],
  )
  return now

}

async function __policy(client, extend_s = 150) {

  const result = await client.query(
    'select * from public.v9_refresh_active_session_policy($1, $2, $3)',
    [__session_id, __project_id, extend_s],
  )
  assert.equal(result.rows.length, 1)
  return result.rows[0]

}

async function __check(client) {

  const result = await client.query(
    'select * from public.v9_check_active_session_policy($1, $2)',
    [__session_id, __project_id],
  )
  assert.equal(result.rows.length, 1)
  return result.rows[0]

}

async function __assert_terminal_pair(client, expected_reason) {

  const checked   = await __check(client)
  const refreshed = await __policy(client)
  assert.equal(checked.terminal_reason, expected_reason)
  assert.deepEqual(checked, refreshed)

}

async function __test_precedence(client) {

  let now = await __seed_authority(client, {
    expires_at : 1,
    metadata   : { kick_at: 1, kick_key: 'scheduled' },
    user_status: 'banned',
  })
  await __assert_terminal_pair(client, 'session_expired')

  now = await __seed_authority(client, {
    metadata   : { kick_at: 1, kick_key: 'scheduled' },
    user_status: 'banned',
  })
  await __assert_terminal_pair(client, 'scheduled_shutdown')

  await __seed_authority(client, {
    frozen_at   : now,
    key_expire  : 1,
    script_status: 'inactive',
    user_status : 'banned',
  })
  await __assert_terminal_pair(client, 'user_banned')

  await __seed_authority(client, {
    frozen_at   : now,
    key_expire  : 1,
    script_status: 'inactive',
  })
  await __assert_terminal_pair(client, 'user_frozen')

  await __seed_authority(client, { key_expire: 1, script_status: 'inactive' })
  await __assert_terminal_pair(client, 'user_expired')

  await __seed_authority(client, { script_status: 'inactive', with_user: false })
  await __assert_terminal_pair(client, 'user_missing')

  await __seed_authority(client, { auth_kind: 'ffa', ffa_mode: true, script_status: 'inactive', with_user: false })
  await __assert_terminal_pair(client, 'script_inactive')

}

async function __test_check_does_not_renew(client) {

  await __seed_authority(client)
  const before  = (await client.query('select expires_at from public.sessions where session_id = $1', [__session_id])).rows[0].expires_at
  const checked = await __check(client)
  const after   = (await client.query('select expires_at from public.sessions where session_id = $1', [__session_id])).rows[0].expires_at
  assert.equal(checked.decision, 'allow')
  assert.equal(checked.expires_at, before)
  assert.equal(after, before)

}

async function __test_user_delete_fence(client) {

  const now = await __seed_authority(client)
  const result = await client.query(
    'select * from public.user_delete_with_session_expiry($1, $2)',
    [__user_id, __project_id],
  )
  assert.deepEqual(result.rows, [{
    deleted      : true,
    expired_count: '1',
    session_ids  : [__session_id],
  }])
  assert.equal((await client.query('select count(*)::integer as count from public.users')).rows[0].count, 0)
  const session = (await client.query(
    'select user_id, expires_at from public.sessions where session_id = $1',
    [__session_id],
  )).rows[0]
  assert.equal(session.user_id, null)
  assert.ok(Number(session.expires_at) < now)

}

async function __test_delete_policy_lock_order(admin) {

  await __seed_authority(admin)
  const policy = __client()
  const deleter = __client()
  await Promise.all([policy.connect(), deleter.connect()])
  try {
    await policy.query('begin')
    assert.equal((await __check(policy)).decision, 'allow')

    const pending_delete = deleter.query(
      'select * from public.user_delete_with_session_expiry($1, $2)',
      [__user_id, __project_id],
    )
    const before_policy_commit = await Promise.race([
      pending_delete.then(() => 'resolved'),
      new Promise(resolve => setTimeout(() => resolve('blocked'), 150)),
    ])
    assert.equal(before_policy_commit, 'blocked')

    await policy.query('commit')
    const deleted = await pending_delete
    assert.deepEqual(deleted.rows, [{
      deleted      : true,
      expired_count: '1',
      session_ids  : [__session_id],
    }])
  } finally {
    await policy.query('rollback').catch(() => {})
    await deleter.query('rollback').catch(() => {})
    await Promise.all([policy.end(), deleter.end()])
  }

  await __seed_authority(admin)
  const delete_first = __client()
  const policy_second = __client()
  await Promise.all([delete_first.connect(), policy_second.connect()])
  try {
    await delete_first.query('begin')
    await delete_first.query(
      'select * from public.user_delete_with_session_expiry($1, $2)',
      [__user_id, __project_id],
    )

    const pending_policy = __check(policy_second)
    const before_delete_commit = await Promise.race([
      pending_policy.then(() => 'resolved'),
      new Promise(resolve => setTimeout(() => resolve('blocked'), 150)),
    ])
    assert.equal(before_delete_commit, 'blocked')

    await delete_first.query('commit')
    assert.equal((await pending_policy).terminal_reason, 'session_expired')
  } finally {
    await delete_first.query('rollback').catch(() => {})
    await policy_second.query('rollback').catch(() => {})
    await Promise.all([delete_first.end(), policy_second.end()])
  }

}

async function __test_key_expiry_equality(client) {

  for (let attempt = 0; attempt < 5; attempt++) {
    const now = await __seed_authority(client)
    await client.query('update public.users set key_expire = $1 where id = $2', [now, __user_id])
    const result = await __policy(client)
    const observed = Number((await client.query("select floor(extract(epoch from clock_timestamp()))::bigint as now")).rows[0].now)
    if (observed === now) {
      assert.equal(result.decision, 'allow')
      return
    }
  }
  throw new Error('database clock crossed every equality probe window')

}

async function __test_snapshot_bounds(client) {

  await __seed_authority(client)
  await client.query('truncate table public.sessions')
  let rows = await client.query(
    'select * from public.v9_active_sessions_for_user($1, $2)',
    [__user_id, __project_id],
  )
  assert.deepEqual(rows.rows, [{ session_id: null, exact_count: '0' }])

  await client.query(
    `insert into public.sessions(
       session_id, user_id, script_id, project_id, started, expires_at,
       protocol_version, metadata, created_at, auth_kind
     )
     select 'snapshot-' || lpad(value::text, 4, '0'), $1, $2, $3, true,
            floor(extract(epoch from clock_timestamp()))::bigint + 600,
            'v9', '{}'::jsonb, clock_timestamp() - make_interval(secs => value), 'claimed'
       from generate_series(1, 1000) value`,
    [__user_id, __script_id, __project_id],
  )
  rows = await client.query(
    'select * from public.v9_active_sessions_for_user($1, $2)',
    [__user_id, __project_id],
  )
  assert.equal(rows.rows.length, 1000)
  assert.ok(rows.rows.every(row => row.exact_count === '1000'))

  await client.query(
    `insert into public.sessions(
       session_id, user_id, script_id, project_id, started, expires_at,
       protocol_version, metadata, created_at, auth_kind
     ) values(
       'snapshot-1001', $1, $2, $3, true,
       floor(extract(epoch from clock_timestamp()))::bigint + 600,
       'v9', '{}'::jsonb, clock_timestamp(), 'claimed'
     )`,
    [__user_id, __script_id, __project_id],
  )
  rows = await client.query(
    'select * from public.v9_active_sessions_for_user($1, $2)',
    [__user_id, __project_id],
  )
  assert.equal(rows.rows.length, 1000)
  assert.ok(rows.rows.every(row => row.exact_count === '1001'))

  rows = await client.query(
    'select * from public.v9_active_sessions_for_users(array[$1, $1]::uuid[], $2)',
    [__user_id, __project_id],
  )
  assert.equal(rows.rows.length, 1000)
  assert.ok(rows.rows.every(row => row.exact_count === '1001'))

  rows = await client.query(
    'select * from public.v9_active_sessions_for_users(array[$1]::uuid[], $2)',
    [__user_id, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
  )
  assert.deepEqual(rows.rows, [{ session_id: null, exact_count: '0' }])

  rows = await client.query(
    'select * from public.v9_active_sessions_for_users(array_fill($1::uuid, array[1001]), $2)',
    [__user_id, __project_id],
  )
  assert.deepEqual(rows.rows, [{ session_id: null, exact_count: '0' }])

}

async function __test_serialization(admin) {

  await __seed_authority(admin)
  const first  = __client()
  const second = __client()
  await Promise.all([first.connect(), second.connect()])
  try {
    await first.query('begin')
    const first_result = await __policy(first)
    assert.equal(first_result.decision, 'allow')

    const second_policy = __policy(second)
    const before_commit = await Promise.race([
      second_policy.then(() => 'resolved'),
      new Promise(resolve => setTimeout(() => resolve('blocked'), 150)),
    ])
    assert.equal(before_commit, 'blocked')

    await first.query("update public.users set status = 'banned' where id = $1", [__user_id])
    await first.query('commit')
    const second_result = await second_policy
    assert.equal(second_result.terminal_reason, 'user_banned')

    await __seed_authority(admin)
    await first.query('begin')
    await first.query("update public.scripts set status = 'inactive' where id = $1", [__script_id])
    const script_policy = __policy(second)
    const script_before_commit = await Promise.race([
      script_policy.then(() => 'resolved'),
      new Promise(resolve => setTimeout(() => resolve('blocked'), 150)),
    ])
    assert.equal(script_before_commit, 'blocked')
    await first.query('commit')
    assert.equal((await script_policy).terminal_reason, 'script_inactive')
  } finally {
    await first.query('rollback').catch(() => {})
    await second.query('rollback').catch(() => {})
    await Promise.all([first.end(), second.end()])
  }

}

async function __test_drained_script_delete(admin) {

  await __seed_authority(admin)
  const drain   = __client()
  const renewal = __client()
  const removal = __client()
  await Promise.all([drain.connect(), renewal.connect(), removal.connect()])
  try {
    await admin.query("update public.scripts set status = 'inactive' where id = $1", [__script_id])
    await drain.query('begin')
    await drain.query('update public.sessions set expires_at = 1 where script_id = $1', [__script_id])

    const pending_policy = __policy(renewal)
    const before_commit  = await Promise.race([
      pending_policy.then(() => 'resolved'),
      new Promise(resolve => setTimeout(() => resolve('blocked'), 150)),
    ])
    assert.equal(before_commit, 'blocked')

    await drain.query('commit')
    const pending_delete = removal.query('delete from public.scripts where id = $1', [__script_id])
    const [policy_result, delete_result] = await Promise.all([pending_policy, pending_delete])
    assert.equal(policy_result.terminal_reason, 'session_expired')
    assert.equal(delete_result.rowCount, 1)
  } finally {
    await drain.query('rollback').catch(() => {})
    await renewal.query('rollback').catch(() => {})
    await removal.query('rollback').catch(() => {})
    await Promise.all([drain.end(), renewal.end(), removal.end()])
  }

}

async function __main() {

  const admin = __client()
  await admin.connect()
  try {
    const identity = await admin.query('select current_database() as database, current_user as role')
    assert.equal(identity.rows[0].database, __configured_database)
    const existing = await admin.query(
      `select count(*)::integer as count
         from pg_catalog.pg_class c
         join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relkind in ('r', 'p')`,
    )
    assert.equal(existing.rows[0].count, 0, 'isolated policy database must start empty')

    await admin.query(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin;
      create table public.scripts(
        id uuid primary key,
        project_id uuid not null,
        status text not null,
        ffa_mode boolean not null default false
      );
      create table public.users(
        id uuid primary key,
        project_id uuid not null,
        status text not null,
        frozen_at bigint,
        key_expire bigint
      );
      create table public.sessions(
        session_id text primary key,
        user_id uuid references public.users(id) on delete set null,
        script_id uuid references public.scripts(id) on delete cascade,
        project_id uuid not null,
        started boolean not null default false,
        expires_at bigint not null,
        protocol_version text,
        metadata jsonb,
        created_at timestamptz not null default clock_timestamp()
      );
    `)
    for (const migration of __migrations) {
      await admin.query(await readFile(migration, 'utf8'))
    }

    await __seed_authority(admin)
    await __expect_role_denied(admin, 'anon')
    await __expect_role_denied(admin, 'authenticated')
    await admin.query('set role service_role')
    assert.equal((await __policy(admin)).decision, 'allow')
    assert.equal((await __check(admin)).decision, 'allow')
    await assert.rejects(
      admin.query('select * from public.v9_evaluate_active_session_policy_internal($1, $2, false, null::integer)', [
        __session_id,
        __project_id,
      ]),
      error => error?.code === '42501',
    )
    await admin.query('reset role')

    await __test_precedence(admin)
    await __test_check_does_not_renew(admin)
    await __test_user_delete_fence(admin)
    await __test_key_expiry_equality(admin)
    await __test_snapshot_bounds(admin)
    await __test_serialization(admin)
    await __test_drained_script_delete(admin)
    await __test_delete_policy_lock_order(admin)

    console.log(JSON.stringify({
      acl          : true,
      check        : 'no-renew',
      equality     : true,
      precedence   : true,
      serialization: true,
      script_delete: 'drained',
      user_delete  : 'session-fenced',
      delete_policy: 'lock-order-safe',
      snapshots    : [0, 1000, 1001],
    }))
  } finally {
    await admin.end()
  }

}

await __main()
