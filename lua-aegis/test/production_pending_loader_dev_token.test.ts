import assert               from 'node:assert/strict'
import { readFile }         from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import test                 from 'node:test'
import { fileURLToPath }    from 'node:url'

const __root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('production staged token transfer is scoped, private, short-lived, and cleaned up', async () => {

  const [script, workflow] = await Promise.all([
    readFile(resolve(__root, 'scripts/__mint_production_pending_loader_dev_token.ts'), 'utf8'),
    readFile(resolve(__root, '../.github/workflows/luraph_customer_e2e.yml'), 'utf8'),
  ])

  assert.match(script, /PRODUCTION_PENDING_LOADER_DEV_TOKEN !== '1'/)
  assert.match(script, /get_dev_config_fresh\(\)/)
  assert.match(script, /is_pinned_dev_config\(__config\)/)
  assert.match(script, /mint_dev_token\(__OPERATOR_DISCORD_ID/)
  assert.match(script, /flag: 'wx', mode: 0o600/)
  assert.match(script, /expires_at: Date\.now\(\) \+ DEV_TOKEN_TTL_MS/)
  assert.doesNotMatch(script, /console\.log\([^\n]*__token/)

  assert.match(workflow, /pending-loader-dev-token-\$\{\{ github\.run_id \}\}/)
  assert.match(workflow, /retention-days: 1/)
  assert.match(workflow, /pending_loader_dev_token\.json/)
  assert.match(workflow, /rm -f[\s\S]*pending_loader_dev_token\.json/)

})
