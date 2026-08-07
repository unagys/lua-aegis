import assert        from 'node:assert/strict'
import { readFile }  from 'node:fs/promises'
import test          from 'node:test'

const __auth_controller_path   = new URL('../controller/v3/auth/v3.auth_by_discord.controller.ts', import.meta.url)
const __invite_controller_path = new URL('../controller/v3/invites/v3.invite_oauth.controller.ts', import.meta.url)

test('Invite Rewards hands OAuth to the registered dashboard callback', async () => {
  const auth_source   = await readFile(__auth_controller_path, 'utf8')
  const invite_source = await readFile(__invite_controller_path, 'utf8')

  assert.match(invite_source, /new URL\('\/api\/v3\/auth\/by-discord', env\.env\.api_url\)/)
  assert.match(invite_source, /url\.searchParams\.set\('mode', 'invite'\)/)
  assert.ok(auth_source.includes("const __redirect_uri = `${env.env.api_url.replace(/\\/+$/, '')}/api/v3/auth/by-discord`"))
  assert.match(auth_source, /scope\s+: __discord_invite_scope/)
})

test('Invite OAuth is nonce-bound and validates the enabled opaque target twice', async () => {
  const auth_source   = await readFile(__auth_controller_path, 'utf8')
  const invite_source = await readFile(__invite_controller_path, 'utf8')

  assert.match(invite_source, /\^\[a-f0-9\]\{32\}\$/)
  assert.match(invite_source, /if \(!cfg\?\.enabled\)/)
  assert.match(auth_source, /state_value = `\$\{state_nonce\}:invite:\$\{cfg\.slug_token\}`/)
  assert.match(auth_source, /state_nonce !== stored_nonce/)
  assert.match(auth_source, /state_payload\.startsWith\('invite:'\) && !invite_config\?\.enabled/)
})

test('Invite callback exits before dashboard account and token mutation', async () => {
  const auth_source   = await readFile(__auth_controller_path, 'utf8')
  const invite_source = await readFile(__invite_controller_path, 'utf8')
  const invite_exit   = auth_source.indexOf('if (invite_config) {')
  const account_login = auth_source.indexOf('const existing = await account_registry.registry_by_discord')

  assert.ok(invite_exit > 0)
  assert.ok(account_login > invite_exit)
  assert.match(auth_source, /domain\s+: __invite_cookie_domain\(\)/)
  assert.doesNotMatch(invite_source, /discord\.com\/api\/oauth2\/token|discord\.com\/api\/users\/@me|access_token/)
})
