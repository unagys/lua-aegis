import assert                      from 'node:assert/strict'
import { mkdtempSync,
         mkdirSync,
         rmSync,
         writeFileSync,
         readFileSync }           from 'node:fs'
import { tmpdir }                  from 'node:os'
import path                        from 'node:path'
import { afterEach, test }         from 'node:test'
import { verify_next_build_integrity } from '@/scripts/assert_next_build_integrity'

const __temp_roots: string[] = []

function __fixture(html: string, assets: string[] = ['chunks/app.js']): string {

  const __root = mkdtempSync(path.join(tmpdir(), 'next-build-integrity-'))
  __temp_roots.push(__root)
  mkdirSync(path.join(__root, 'server', 'app'), { recursive: true })
  writeFileSync(path.join(__root, 'BUILD_ID'), 'fixture-build')
  writeFileSync(path.join(__root, 'server', 'app', 'index.html'), html)
  for (const __asset of assets) {
    const __asset_abs = path.join(__root, 'static', __asset)
    mkdirSync(path.dirname(__asset_abs), { recursive: true })
    writeFileSync(__asset_abs, 'fixture')
  }
  return __root

}

afterEach(() => {
  for (const __root of __temp_roots.splice(0)) rmSync(__root, { recursive: true, force: true })
})

test('accepts one deployment ID with complete static assets', () => {
  const __root = __fixture([
    '<link href="/_s/static/chunks/app.css?dpl=current-build">',
    '<script src="/_next/static/chunks/app.js?dpl=current-build"></script>',
  ].join(''), ['chunks/app.css', 'chunks/app.js'])

  assert.deepEqual(verify_next_build_integrity(__root), {
    deployment_id : 'current-build',
    rendered_files: 1,
    static_assets : 2,
  })
})

test('rejects rendered output containing mixed deployment IDs', () => {
  const __root = __fixture([
    '<script src="/_next/static/chunks/app.js?dpl=old-build"></script>',
    '<script src="/_next/static/chunks/app.js?dpl=new-build"></script>',
  ].join(''))

  assert.throws(
    () => verify_next_build_integrity(__root),
    /expected one deployment ID, found 2 \(new-build, old-build\)/,
  )
})

test('rejects references to missing static assets', () => {
  const __root = __fixture('<script src="/_next/static/chunks/missing.js?dpl=current-build"></script>', [])

  assert.throws(
    () => verify_next_build_integrity(__root),
    /referenced static asset\(s\) are missing: chunks\/missing\.js/,
  )
})

test('deploy stops the old web process before swapping the build tree', () => {
  const __deploy  = readFileSync(path.resolve(process.cwd(), '..', 'deploy', 'deploy.sh'), 'utf8')
  const __gate    = __deploy.indexOf('npm run build-integrity -- .next.new')
  const __stop    = __deploy.indexOf('pm2 stop lua-aegis-web', __gate)
  const __swap    = __deploy.indexOf('mv .next.new .next', __stop)
  const __restart = __deploy.indexOf('pm2 restart lua-aegis-web --update-env', __swap)

  assert.ok(__gate >= 0, 'candidate integrity gate must be present')
  assert.ok(__gate < __stop, 'candidate integrity gate must run before stopping production')
  assert.ok(__stop < __swap, 'old workers must stop before the build tree changes')
  assert.ok(__swap < __restart, 'the promoted build must exist before the web process restarts')
})

test('runtime deploy guard accepts streamed prefixes but rejects another build ID', () => {
  const __deploy = readFileSync(path.resolve(process.cwd(), '..', 'deploy', 'deploy.sh'), 'utf8')

  assert.match(__deploy, /printf '%s' "\$EXPECTED_DEPLOYMENT_ID" > \.next\.new\/DEPLOYMENT_ID/)
  assert.match(__deploy, /case "\$EXPECTED_DEPLOYMENT_ID" in\n      "\$RUNTIME_DEPLOYMENT_ID"\*\) ;;/)
  assert.match(__deploy, /RUNTIME_UNEXPECTED_IDS=/)
  assert.match(__deploy, /RUNTIME_HAS_EXPECTED/)
})

test('PM2 receives the verified deployment ID for promotion and rollback', () => {
  const __deploy       = readFileSync(path.resolve(process.cwd(), '..', 'deploy', 'deploy.sh'), 'utf8')
  const __promote_pin  = __deploy.indexOf('export NEXT_DEPLOYMENT_ID="$EXPECTED_DEPLOYMENT_ID"')
  const __promote_pm2  = __deploy.indexOf('pm2 restart lua-aegis-web --update-env', __promote_pin)
  const __rollback_pin = __deploy.indexOf('export NEXT_DEPLOYMENT_ID="$rollback_deployment_id"')
  const __rollback_pm2 = __deploy.indexOf('pm2 restart lua-aegis-web --update-env', __rollback_pin)

  assert.ok(__promote_pin >= 0 && __promote_pin < __promote_pm2)
  assert.ok(__rollback_pin >= 0 && __rollback_pin < __rollback_pm2)
})

test('normal deploys never rebuild the loader without an explicit override', () => {
  const __deploy = readFileSync(path.resolve(process.cwd(), '..', 'deploy', 'deploy.sh'), 'utf8')

  assert.match(__deploy, /HAS_LOADER_TPL=0/)
  assert.match(__deploy, /if \[ "\$\{FORCE_LOADER_REBUILD:-0\}" = "1" \]; then/)
  assert.doesNotMatch(__deploy, /HAS_LOADER_TPL=\$\(echo "\$CHANGED"/)
})

test('manual workflow dispatch explicitly rebuilds the website', () => {
  const __root     = path.resolve(process.cwd(), '..')
  const __deploy   = readFileSync(path.join(__root, 'deploy', 'deploy.sh'), 'utf8')
  const __workflow = readFileSync(path.join(__root, '.github', 'workflows', 'deploy.yml'), 'utf8')

  assert.match(__deploy, /if \[ "\$\{FORCE_WEB_REBUILD:-0\}" = "1" \]; then/)
  assert.match(__workflow, /FORCE_WEB_REBUILD: \$\{\{ github\.event_name == 'workflow_dispatch' && '1' \|\| '0' \}\}/)
})
