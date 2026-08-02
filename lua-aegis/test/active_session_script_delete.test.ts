import assert             from 'node:assert/strict'
import test               from 'node:test'
import { readFile }       from 'node:fs/promises'
import { fileURLToPath }  from 'node:url'
import { dirname, join }  from 'node:path'

const __root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('script deletion disables and dispatches terminal sessions before physical removal', async () => {

  const source = await readFile(
    join(__root, 'controller/v3/projects/v3.script_manage.controller.ts'),
    'utf8',
  )
  const handler_at = source.indexOf('export async function handle_delete_script')
  const handler    = source.slice(handler_at, source.indexOf('export async function', handler_at + 40))
  const disable_at = handler.indexOf("projects.script_set_status(script_uuid, project.id, 'inactive')")
  const cache_at   = handler.indexOf('script_cache_invalidate(script_uuid)', disable_at)
  const drain_at   = handler.indexOf('__dispatch_script_inactive(script_uuid, project.id)', cache_at)
  const delete_at  = handler.indexOf('projects.script_delete(script_uuid, project.id)')

  assert.ok(handler_at >= 0)
  assert.ok(disable_at >= 0)
  assert.ok(cache_at > disable_at)
  assert.ok(drain_at > cache_at)
  assert.ok(delete_at > drain_at)
  assert.doesNotMatch(handler, /sessions_force_expire_by_script\(/)

})
