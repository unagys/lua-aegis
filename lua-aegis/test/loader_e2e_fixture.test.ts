import assert       from 'node:assert/strict'
import test         from 'node:test'
import { readFile } from 'node:fs/promises'
import { resolve }  from 'node:path'

test('loader E2E provisions an active script instead of relying on the database default', async () => {

  const source = await readFile(resolve(process.cwd(), 'scripts/__loader_e2e_selftest.ts'), 'utf8')

  assert.match(
    source,
    /\.insert\(\{ project_id: proj\.id, name: 'E2E Loader Script', status: 'active', heartbeat: true \}\)/,
  )

})
