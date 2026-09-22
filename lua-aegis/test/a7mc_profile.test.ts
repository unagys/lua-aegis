import assert                         from 'node:assert/strict'
import test                           from 'node:test'
import * as profile                   from '@core/auth/a7mc_profile'
import type { a7mc_entitlement }       from '@core/database/dal/a7mc'
import type { project_row, script_row, user_row } from '@/models/db'

const __discord_id = '123456789012345678'
const __avatar     = `https://cdn.discordapp.com/avatars/${__discord_id}/${'a'.repeat(32)}.png?size=64`
const __created_at = '2026-09-01T12:34:56.123456+00:00'
const __created_s  = '1788266096'
const __now       = 1_790_000_000

function entitlement(): a7mc_entitlement {

  return {
    source : 'users',
    user   : {
      id: 'account-fixture', project_id: 'project-fixture', script_id: 'script-fixture',
      user_key: 'license-must-not-be-in-profile', discord_id: __discord_id,
      discord_username: 'fixture.user', discord_avatar: __avatar, key_expire: __now + 3600,
      created_at: __created_at, updated_at: __created_at, status: 'active', total_executions: 0, total_resets: 0,
      fingerprint: 'fingerprint-must-not-be-in-profile', unban_token: 'token-must-not-be-in-profile',
    },
    unused : null,
    script : { id: 'script-fixture', project_id: 'project-fixture' } as script_row,
    project: { id: 'project-fixture' } as project_row,
  }

}

function with_user(patch: Partial<user_row>): a7mc_entitlement {

  const __value = entitlement()
  __value.user = { ...__value.user!, ...patch }
  return __value

}

test('signed profile contains only scoped public account metadata and actual license expiry', () => {

  assert.deepEqual(profile.a7mc_normalize_account_profile(entitlement()), [
    1, __discord_id, 'fixture.user', '', __avatar, String(__now + 3600), __created_s,
  ])
  assert.equal(profile.a7mc_lease_expiry(entitlement(), __now), __now + 90)

})

test('only an explicit null expiry means lifetime; unknown and malformed expiries fail closed', () => {

  const __lifetime = with_user({ key_expire: null })
  assert.equal(profile.a7mc_normalize_account_profile(__lifetime)[5], '')
  assert.equal(profile.a7mc_lease_expiry(__lifetime, __now), __now + 90)
  for (const __expiry of [undefined, '', '1790000000', NaN, Infinity, -1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const __value = with_user({ key_expire: __expiry as number })
    assert.throws(() => profile.a7mc_normalize_account_profile(__value), /expiry/)
    assert.throws(() => profile.a7mc_lease_expiry(__value, __now), /expiry/)
  }

})

test('lease lifetime ends at the entitlement boundary and expired licenses cannot renew', () => {

  assert.equal(profile.a7mc_lease_expiry(with_user({ key_expire: __now + 1 }), __now), __now + 1)
  assert.equal(profile.a7mc_lease_expiry(with_user({ key_expire: __now + 89 }), __now), __now + 89)
  for (const __expiry of [__now, __now - 1]) {
    assert.throws(() => profile.a7mc_lease_expiry(with_user({ key_expire: __expiry }), __now), /expired/)
  }
  for (const __time of [0, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => profile.a7mc_lease_expiry(entitlement(), __time), /issue time/)
  }

})

test('first-claim keys never borrow an owner Discord identity or key creation date', () => {

  const __value = entitlement()
  __value.source = 'unused_keys'
  __value.user = null
  __value.unused = {
    key: 'unused-license-fixture', project_id: 'project-fixture', script_id: 'script-fixture',
    key_note: '', key_expire: __now + 20, owner_id: __discord_id, created_at: __created_at,
  }
  assert.deepEqual(profile.a7mc_normalize_account_profile(__value, { username: 'other.user', avatar_url: __avatar }), [
    1, '', '', '', '', String(__now + 20), '',
  ])
  assert.equal(profile.a7mc_lease_expiry(__value, __now), __now + 20)

})

test('ambiguous and cross-project or cross-script entitlement rows are rejected', () => {

  const __cases = [with_user({ project_id: 'other-project' }), with_user({ script_id: 'other-script' })]
  const __wrong_project = entitlement()
  __wrong_project.script = { ...__wrong_project.script, project_id: 'other-project' }
  const __missing = entitlement()
  __missing.user = null
  const __wrong_source = entitlement()
  __wrong_source.source = 'unused_keys'
  const __ambiguous = entitlement()
  __ambiguous.unused = {
    key: 'duplicate-fixture', project_id: 'project-fixture', script_id: 'script-fixture',
    key_note: '', key_expire: null, owner_id: null, created_at: __created_at,
  }
  for (const __value of [...__cases, __wrong_project, __missing, __wrong_source, __ambiguous]) {
    assert.throws(() => profile.a7mc_normalize_account_profile(__value), /entitlement/)
  }

})

test('invalid or missing Discord IDs suppress all associated Discord fields', () => {

  for (const __id of [undefined, null, '', '012345678901234567', '18446744073709551616',
    '123456789012345678\n', '123456789012345678\r\n', '123456789012345678\u2028', '123456789012345678\u2029',
    '+123456789012345678', '1.23456789012345678e17']) {
    const __body = profile.a7mc_normalize_account_profile(with_user({ discord_id: __id }), {
      username: 'unassociated', avatar_url: __avatar,
    })
    assert.deepEqual(__body.slice(1, 5), ['', '', '', ''])
  }
  assert.equal(profile.a7mc_normalize_account_profile(with_user({ discord_id: '18446744073709551615' }))[1], '18446744073709551615')

})

test('profile text rejects control characters, lone surrogates, and oversized UTF-8', () => {

  for (const __name of ['bad\nname', 'bad\u0000name', 'bad\u0085name', 'bad\u202ename', '\ud800', 'a'.repeat(129), '😃'.repeat(33)]) {
    assert.equal(profile.a7mc_normalize_account_profile(with_user({ discord_username: __name }))[2], '')
  }
  const __valid = '用户 😃'
  assert.equal(profile.a7mc_normalize_account_profile(with_user({ discord_username: __valid }))[2], __valid)
  assert.equal(profile.a7mc_normalize_account_profile(entitlement(), { username: '\u0000' })[2], 'fixture.user')

})

test('avatars accept scoped Discord CDN images and safely unwrap the existing asset proxy', () => {

  const __proxy = `https://assets.luaegis.net/_s/image?url=${encodeURIComponent(__avatar)}&w=64&q=75`
  assert.equal(profile.a7mc_normalize_account_profile(with_user({ discord_avatar: __proxy }))[4], __avatar)
  const __animated = __avatar.replace(`/${'a'.repeat(32)}.png`, `/a_${'b'.repeat(32)}.gif`)
  assert.equal(profile.a7mc_normalize_account_profile(with_user({ discord_avatar: __animated }))[4], __animated)
  const __default = 'https://cdn.discordapp.com/embed/avatars/5.png'
  assert.equal(profile.a7mc_normalize_account_profile(with_user({ discord_avatar: __default }))[4], __default)
  const __media = __avatar.replace('cdn.discordapp.com', 'media.discordapp.net')
  assert.equal(profile.a7mc_normalize_account_profile(with_user({ discord_avatar: __media }))[4], __media)

})

test('avatars reject foreign owners, credentials, unsafe hosts, redirects, and ambiguous query strings', () => {

  const __bad = [
    __avatar.replace(__discord_id, '223456789012345678'), __avatar.replace('https:', 'http:'),
    __avatar.replace('cdn.discordapp.com', 'cdn.discordapp.com.evil.invalid'),
    __avatar.replace('cdn.discordapp.com', 'user:pass@cdn.discordapp.com'),
    __avatar.replace('cdn.discordapp.com', 'cdn.discordapp.com:443'),
    __avatar.replace('cdn.discordapp.com', 'cdn.discordapp.com:8443'),
    __avatar.replace('/avatars/', '/attachments/'), `${__avatar}#fragment`, `${__avatar}&size=128`,
    `${__avatar}&redirect=https://evil.invalid`, __avatar.replace('size=64', 'size=63'),
    __avatar.replace('/avatars/', '/%61vatars/'), `${__avatar}\n`,
    'javascript:alert(1)', 'data:image/svg+xml,<svg/>', 'https://cdn.discordapp.com/embed/avatars/6.png',
    `https://assets.luaegis.net/_s/image?url=${encodeURIComponent('https://evil.invalid/image.png')}&w=64&q=75`,
    `https://assets.luaegis.net.evil.invalid/_s/image?url=${encodeURIComponent(__avatar)}&w=64&q=75`,
    `https://assets.luaegis.net/_s/image?url=${encodeURIComponent(__avatar)}&url=${encodeURIComponent(__avatar)}&w=64&q=75`,
  ]
  for (const __avatar_url of __bad) {
    assert.equal(profile.a7mc_normalize_account_profile(with_user({ discord_avatar: __avatar_url }))[4], '', __avatar_url)
  }

})

test('account creation accepts RFC3339 seconds while malformed or missing dates stay unknown', () => {

  for (const __date of ['', undefined, '2026-02-30T00:00:00Z', '2026-09-01', 'not-a-date',
    '2026-09-01T12:34:56Z\n', '2026-09-01T12:34:56Z\r\n', '2026-09-01T12:34:56Z\u2028', '2026-09-01T12:34:56Z\u2029',
    '2026-13-01T00:00:00Z', '1969-01-01T00:00:00Z',
    '2026-09-01T24:00:00Z', '2026-09-01T00:00:00+00:60', '2026-09-01T00:60:00Z']) {
    assert.equal(profile.a7mc_normalize_account_profile(with_user({ created_at: __date as string }))[6], '')
  }
  assert.equal(profile.a7mc_normalize_account_profile(with_user({ created_at: '2026-09-01T19:34:56+07:00' }))[6], __created_s)

})

test('cached complete profiles and unlinked accounts never need an external lookup', async () => {

  const __resolve = async () => { assert.fail('unexpected Discord lookup') }
  assert.deepEqual(await profile.a7mc_account_profile(entitlement(), __resolve), profile.a7mc_normalize_account_profile(entitlement()))
  const __unlinked = with_user({ discord_id: null })
  assert.deepEqual(await profile.a7mc_account_profile(__unlinked, __resolve), profile.a7mc_normalize_account_profile(__unlinked))

})

test('partial profiles resolve only the verified Discord identity and retain cached data on failure', async () => {

  const __partial = with_user({ discord_avatar: null })
  const __resolved = await profile.a7mc_account_profile(__partial, async (identity) => {
    assert.deepEqual(identity, { discord_id: __discord_id, discord_username: null, discord_avatar: null })
    return { username: 'fresh.user', avatar_url: __avatar }
  })
  assert.equal(__resolved[2], 'fresh.user')
  assert.equal(__resolved[4], __avatar)
  assert.deepEqual(await profile.a7mc_account_profile(__partial, async () => { throw new Error('fixture unavailable') }),
    profile.a7mc_normalize_account_profile(__partial))
  assert.deepEqual(await profile.a7mc_account_profile(__partial, async () => null), profile.a7mc_normalize_account_profile(__partial))

})

test('slow Discord resolution cannot keep authentication waiting indefinitely', async () => {

  const __partial = with_user({ discord_avatar: null })
  const __body = await profile.a7mc_account_profile(__partial, () => new Promise(() => {}))
  assert.deepEqual(__body, profile.a7mc_normalize_account_profile(__partial))

})
