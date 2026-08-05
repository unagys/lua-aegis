import assert            from 'node:assert/strict'
import { readFile }      from 'node:fs/promises'
import test              from 'node:test'
import { fileURLToPath } from 'node:url'

test('silent refresh preserves CSRF enforcement for mutating API requests', async () => {
  const middleware_path = fileURLToPath(new URL('../middleware.ts', import.meta.url))
  const source          = await readFile(middleware_path, 'utf8')
  const branch_start    = source.indexOf('if (refreshed) {')
  const branch_end      = source.indexOf('// - no valid refresh token', branch_start)
  const refresh_branch  = source.slice(branch_start, branch_end)

  assert.ok(branch_start >= 0)
  assert.ok(branch_end > branch_start)
  assert.match(refresh_branch, /__mutating_methods\.has\(req\.method\)/)
  assert.match(refresh_branch, /verify_csrf\(req\.headers\.get\('x-csrf-token'\), __refreshed_sub\)/)
  assert.ok(refresh_branch.indexOf('verify_csrf') < refresh_branch.indexOf('read_only_blocked'))
})
