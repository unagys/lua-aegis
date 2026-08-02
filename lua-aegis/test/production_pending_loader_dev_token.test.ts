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

test('staged server canary is minimal, health-gated, loader-preserving, and reversible', async () => {

  const workflow = await readFile(
    resolve(__root, '../.github/workflows/luraph_customer_e2e.yml'),
    'utf8',
  )
  const build_start   = workflow.indexOf('      - name: Build minimal staged server canary')
  const restore_start = workflow.indexOf('      - name: Restore staged server canary')
  const next_step     = workflow.indexOf('      - name: Create persistent database backup')

  assert.notEqual(build_start, -1)
  assert.notEqual(restore_start, -1)
  assert.notEqual(next_step, -1)

  const deploy_section  = workflow.slice(build_start, restore_start)
  const restore_section = workflow.slice(restore_start, next_step)

  assert.match(workflow, /- deploy-staged-server-canary/)
  assert.match(workflow, /- restore-staged-server-canary/)
  assert.match(workflow, /group: deploy-vps/)
  assert.match(deploy_section, /live_head="\$\(git -C \/srv\/lua-aegis rev-parse HEAD\)"/)
  assert.match(deploy_section, /live_snapshot="\$\(git -C \/srv\/lua-aegis stash create\)"/)
  assert.match(deploy_section, /git restore --source="\$live_head" --staged --worktree -- \./)
  assert.match(deploy_section, /export NEXT_DIST_DIR=\.next\.staged-loader-canary/)
  assert.match(deploy_section, /npm run build/)
  assert.match(deploy_section, /actual="\$\(git diff --name-only "\$live_head" -- \| sort\)"/)
  assert.match(deploy_section, /cp -a \/srv\/lua-aegis\/lua-aegis\/core\/loader\/loader\.obfuscated\.luau/)
  assert.match(deploy_section, /cp -a \/srv\/lua-aegis\/lua-aegis\/core\/loader\/loader_builds/)
  assert.match(deploy_section, /cp -al \/srv\/lua-aegis\/lua-aegis\/node_modules node_modules/)
  assert.match(deploy_section, /value\.healthy !== true/)
  assert.match(deploy_section, /value\.isdown !== false/)
  assert.match(deploy_section, /value\.secrets !== true/)
  assert.match(deploy_section, /sha256sum "\$loader_file"/)
  assert.match(deploy_section, /verify_staged_route/)
  assert.match(deploy_section, /digest !== bundle\.sha256/)
  assert.match(deploy_section, /Buffer\.byteLength\(body, 'utf8'\) !== bundle\.size_bytes/)
  assert.match(deploy_section, /CANARY_BASE_BUILD_ID="\$base_build_id"/)
  assert.match(deploy_section, /CANARY_BASE_TREE="\$STAGED_SERVER_CANARY_BASE_TREE"/)
  assert.match(deploy_section, /CANARY_BUILD_ID="\$candidate_build_id"/)
  assert.match(deploy_section, /CANARY_MARKER="\$STAGED_SERVER_CANARY_MARKER"/)
  assert.match(deploy_section, /mv "\$app_dir\/\.next" "\$backup_dir"/)
  assert.match(deploy_section, /mv "\$backup_dir" "\$app_dir\/\.next"/)
  assert.doesNotMatch(deploy_section, /deploy\.sh|build-loader|build_loader/)

  assert.match(restore_section, /before_restore_loader_sha/)
  assert.match(restore_section, /expected_canary_build_id/)
  assert.match(restore_section, /Production build changed while the staged server canary was active/)
  assert.match(restore_section, /Production canary marker changed while the staged server canary was active/)
  assert.match(restore_section, /mv "\$app_dir\/\.next" "\$retired_dir"/)
  assert.match(restore_section, /mv "\$backup_dir" "\$app_dir\/\.next"/)
  assert.match(restore_section, /mv "\$app_dir\/\.next" "\$backup_dir"/)
  assert.match(restore_section, /after_restore_loader_sha/)
  assert.doesNotMatch(restore_section, /deploy\.sh|build-loader|build_loader/)

})
