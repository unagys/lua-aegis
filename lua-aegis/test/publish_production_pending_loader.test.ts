import assert                                   from 'node:assert/strict'
import { createHash }                           from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir }                               from 'node:os'
import { join }                                 from 'node:path'
import test                                     from 'node:test'
import {
  inspect_verified_pending_loader,
  publish_production_pending_loader,
} from '../scripts/__publish_production_pending_loader'

test('pending loader publisher adds a verified artifact without touching the live slot', async () => {

  const __root = await mkdtemp(join(tmpdir(), 'lua-aegis-pending-loader-'))
  try {
    const __source_app = join(__root, 'source')
    const __target_app = join(__root, 'target')
    const __version    = 1_785_700_001
    const __artifact   = Buffer.from('LPH pending obfuscated loader fixture')
    const __sha256     = createHash('sha256').update(__artifact).digest('hex')
    const __source_builds = join(__source_app, 'core', 'loader', 'loader_builds')
    const __target_builds = join(__target_app, 'core', 'loader', 'loader_builds')
    await mkdir(join(__source_builds, String(__version)), { recursive: true })
    await mkdir(__target_builds, { recursive: true })
    await writeFile(join(__source_builds, String(__version), 'loader.obfuscated.luau'), __artifact)
    await writeFile(join(__source_builds, 'manifest.json'), JSON.stringify([{
      version        : __version,
      size_bytes     : __artifact.length,
      sha256         : __sha256,
      status         : 'pending',
      created_at     : Date.now(),
      safety_profile : 'balanced-v1',
    }]))
    await writeFile(join(__target_builds, 'manifest.json'), '[]')
    await writeFile(join(__target_app, 'core', 'loader', 'loader.obfuscated.luau'), 'live artifact')

    const __summary = await publish_production_pending_loader(__source_app, __target_app)
    const __verified = await inspect_verified_pending_loader(__target_app)
    const __live    = await readFile(join(__target_app, 'core', 'loader', 'loader.obfuscated.luau'), 'utf8')
    const __staged  = await readFile(join(__target_builds, String(__version), 'loader.obfuscated.luau'))
    const __manifest = JSON.parse(await readFile(join(__target_builds, 'manifest.json'), 'utf8')) as unknown[]

    assert.deepEqual(__summary, {
      version      : __version,
      size_bytes   : __artifact.length,
      sha256       : __sha256,
      target_status: 'pending',
    })
    assert.deepEqual(__verified, __summary)
    assert.equal(__live, 'live artifact')
    assert.deepEqual(__staged, __artifact)
    assert.equal(__manifest.length, 1)
  } finally {
    await rm(__root, { recursive: true, force: true })
  }

})
