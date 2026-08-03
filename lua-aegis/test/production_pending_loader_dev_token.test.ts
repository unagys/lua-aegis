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

  const [workflow, recovery, cache_gate] = await Promise.all([
    readFile(resolve(__root, '../.github/workflows/luraph_customer_e2e.yml'), 'utf8'),
    readFile(resolve(__root, 'scripts/staged_server_canary_recovery.ts'), 'utf8'),
    readFile(resolve(__root, 'scripts/staged_sdk_cache_gate.ts'), 'utf8'),
  ])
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
  assert.match(deploy_section, /npx tsx scripts\/build_sdk_library_source\.ts --check/)
  assert.match(deploy_section, /npx tsx scripts\/build_sdk_library_source\.ts --stamp "\$canary_marker"/)
  assert.match(deploy_section, /npm run build/)
  assert.match(deploy_section, /actual="\$\(git diff --name-only "\$live_head" -- \| sort\)"/)
  assert.match(deploy_section, /lua-aegis\/app\/sdk\/library\.lua\/route\.ts/)
  assert.match(deploy_section, /lua-aegis\/app\/scripts\/v4\/req\/luaegisinit\.luau\/route\.ts/)
  assert.match(deploy_section, /lua-aegis\/controller\/v3\/keys\/v3\.keys_check\.controller\.ts/)
  assert.match(deploy_section, /lua-aegis\/core\/cache\/loader_src_cache\.ts/)
  assert.match(deploy_section, /lua-aegis\/core\/loader\/sdk_library\.lua/)
  assert.match(deploy_section, /lua-aegis\/core\/loader\/sdk_library_source\.generated\.ts/)
  assert.match(deploy_section, /lua-aegis\/scripts\/build_sdk_library_source\.ts/)
  assert.match(deploy_section, /lua-aegis\/scripts\/staged_sdk_cache_gate\.ts/)
  assert.match(deploy_section, /lua-aegis\/scripts\/staged_server_canary_recovery\.ts/)
  assert.match(deploy_section, /cp -a \/srv\/lua-aegis\/lua-aegis\/core\/loader\/loader\.obfuscated\.luau/)
  assert.match(deploy_section, /cp -a \/srv\/lua-aegis\/lua-aegis\/core\/loader\/loader_builds/)
  assert.match(deploy_section, /cp -al \/srv\/lua-aegis\/lua-aegis\/node_modules node_modules/)
  assert.match(deploy_section, /value\.healthy !== true/)
  assert.match(deploy_section, /value\.isdown !== false/)
  assert.match(deploy_section, /value\.secrets !== true/)
  assert.match(deploy_section, /sha256sum "\$loader_file"/)
  assert.match(deploy_section, /verify_staged_route/)
  assert.match(deploy_section, /verify_staged_sdk_route/)
  assert.match(deploy_section, /response\.headers\.get\('etag'\)/)
  assert.match(deploy_section, /x-lua-aegis-sdk-body-sha256/)
  assert.match(deploy_section, /x-lua-aegis-sdk-source-sha256/)
  assert.match(deploy_section, /x-lua-aegis-build-identity/)
  assert.match(deploy_section, /purge_and_verify_public_sdk/)
  assert.match(deploy_section, /purge_and_warm_public_base_sdk/)
  assert.equal([...deploy_section.matchAll(/purge_and_verify_public_sdk/g)].length, 2)
  assert.equal([...deploy_section.matchAll(/purge_and_warm_public_base_sdk/g)].length, 2)
  assert.equal(
    deploy_section.indexOf('purge_and_verify_public_sdk', deploy_section.indexOf('canary_fs activate'))
      > deploy_section.indexOf('wait_for_health', deploy_section.indexOf('canary_fs activate')),
    true,
  )
  assert.equal(
    deploy_section.indexOf('purge_and_warm_public_base_sdk', deploy_section.indexOf('rollback_canary()'))
      > deploy_section.indexOf('canary_fs restore', deploy_section.indexOf('rollback_canary()')),
    true,
  )
  assert.match(deploy_section, /CANARY_SDK_SHA="\$STAGED_SERVER_CANARY_SDK_SHA"/)
  assert.match(deploy_section, /scripts\/staged_sdk_cache_gate\.ts candidate/)
  assert.equal([...deploy_section.matchAll(/scripts\/staged_sdk_cache_gate\.ts base/g)].length, 1)
  assert.match(deploy_section, /stat -c '%d'/)
  assert.match(deploy_section, /canary_fs prepare/)
  assert.match(deploy_section, /canary_fs activate/)
  assert.match(deploy_section, /canary_fs restore/)
  assert.match(deploy_section, /canary_fs finalize/)
  assert.match(deploy_section, /Base recovery is not proven; recovery state is preserved/)
  assert.match(deploy_section, /Staged server canary failure path already exists/)
  assert.match(deploy_section, /digest !== bundle\.sha256/)
  assert.match(deploy_section, /Buffer\.byteLength\(body, 'utf8'\) !== bundle\.size_bytes/)
  assert.match(deploy_section, /STAGED_SERVER_CANARY_BASE_BUILD_ID="\$base_build_id"/)
  assert.match(deploy_section, /STAGED_SERVER_CANARY_BUILD_ID="\$candidate_build_id"/)
  assert.doesNotMatch(deploy_section, /deploy\.sh|build-loader|build_loader/)

  assert.match(restore_section, /before_restore_loader_sha/)
  assert.match(restore_section, /expected_canary_build_id/)
  assert.match(restore_section, /expected_sdk_sha/)
  assert.match(restore_section, /EXPECTED_SDK_SHA="\$expected_sdk_sha"/)
  assert.match(restore_section, /Base runtime was restored, but the prior canary SDK identity check failed/)
  assert.match(restore_section, /active_kind=missing/)
  assert.match(restore_section, /active_kind=base/)
  assert.match(restore_section, /active_kind=canary/)
  assert.match(restore_section, /verify_base_runtime/)
  assert.match(restore_section, /Active production build does not match the recovery ledger/)
  assert.match(restore_section, /active_marker.*expected_canary_marker/)
  assert.match(restore_section, /canary_fs restore/)
  assert.match(restore_section, /canary_fs finalize/)
  assert.match(restore_section, /purge_and_warm_public_base_sdk/)
  assert.equal([...restore_section.matchAll(/purge_and_warm_public_base_sdk/g)].length, 3)
  assert.equal(
    restore_section.indexOf('purge_and_warm_public_base_sdk', restore_section.indexOf('rollback_restore()'))
      > restore_section.indexOf('canary_fs restore', restore_section.indexOf('rollback_restore()')),
    true,
  )
  assert.equal(
    restore_section.indexOf('purge_and_warm_public_base_sdk', restore_section.indexOf('trap rollback_restore ERR'))
      > restore_section.indexOf('canary_fs restore', restore_section.indexOf('trap rollback_restore ERR')),
    true,
  )
  assert.equal([...restore_section.matchAll(/scripts\/staged_sdk_cache_gate\.ts base/g)].length, 1)
  assert.match(restore_section, /after_restore_loader_sha/)
  assert.doesNotMatch(restore_section, /deploy\.sh|build-loader|build_loader/)

  assert.match(recovery, /openSync\(__temporary, 'wx', 0o600\)/)
  assert.match(recovery, /writeFileSync\(__fd, JSON\.stringify\(state\), 'utf8'\)/)
  assert.match(recovery, /renameSync\(__temporary, state_file\)/)
  assert.match(recovery, /__fsync_parents\(source, destination\)/)
  assert.match(recovery, /after_base_to_backup/)
  assert.match(recovery, /after_canary_to_retired/)
  assert.match(recovery, /after_backup_to_active/)

  assert.match(cache_gate, /__url\.pathname !== '\/sdk\/library\.lua'/)
  assert.match(cache_gate, /JSON\.stringify\(\{ files: \[public_url\.toString\(\)\] \}\)/)
  assert.match(cache_gate, /__status === 'dynamic' \|\| __status === 'bypass'/)
  assert.match(cache_gate, /__first && __second/)
  assert.doesNotMatch(cache_gate, /purge_everything/)
  assert.doesNotMatch(workflow, /purge_cache/)

})
