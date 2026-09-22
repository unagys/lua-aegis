import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { a7mc_vps_identity, a7mc_vps_main, a7mc_vps_sources } from '../scripts/db_migrate_a7mc_vps_20260922.mjs'

const __identity = { hostname: 'srv1690506', os_user: 'postgres', database: 'lua_aegis', role: 'postgres', address: null, recovery: false, server_version: '170011' }

test('migration refuses every mismatched production identity', () => {
  a7mc_vps_identity(__identity)
  for (const changes of [{ hostname: 'localhost' }, { os_user: 'root' }, { database: 'postgres' }, { role: 'service_role' }, { address: '127.0.0.1' }, { recovery: true }, { server_version: '150000' }]) {
    assert.throws(() => a7mc_vps_identity({ ...__identity, ...changes }))
  }
})

test('migration requires reviewed source hashes', () => {
  assert.equal(a7mc_vps_sources().length, 4)
  const directory = mkdtempSync(path.join(tmpdir(), 'a7mc-source-'))
  try {
    cpSync(new URL('../core/database/migrations', import.meta.url), path.join(directory, 'core/database/migrations'), { recursive: true })
    appendFileSync(path.join(directory, 'core/database/migrations/150_a7mc_update_delivery.sql'), '\n-- changed\n')
    assert.throws(() => a7mc_vps_sources(directory), /Source hash mismatch/)
  } finally { rmSync(directory, { recursive: true, force: true }) }
})

test('apply requires exact target confirmation before connecting', async () => {
  for (const args of [[], ['--apply'], ['--apply', '--confirm-target', 'localhost/lua_aegis']]) {
    await assert.rejects(a7mc_vps_main(args), /Use --source-check/)
  }
})
