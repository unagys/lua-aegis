import { existsSync,
         readFileSync,
         readdirSync,
         statSync }       from 'node:fs'
import path               from 'node:path'
import { pathToFileURL }  from 'node:url'

const __rendered_extensions = new Set(['.html', '.rsc', '.txt', '.body'])
const __deployment_id_re    = /(?:\?|&)dpl=([A-Za-z0-9._-]+)/g
const __static_asset_re     = /\/(?:_next|_s)\/static\/([^"'?\\\s<>)]+)/g

export type next_build_integrity = {
  deployment_id : string
  rendered_files: number
  static_assets : number
}

function __collect_rendered_files(dir_abs: string): string[] {

  if (!existsSync(dir_abs)) return []

  const __files: string[] = []
  for (const __entry of readdirSync(dir_abs)) {
    const __abs  = path.join(dir_abs, __entry)
    const __stat = statSync(__abs)
    if (__stat.isDirectory()) {
      __files.push(...__collect_rendered_files(__abs))
      continue
    }
    if (__stat.isFile() && __rendered_extensions.has(path.extname(__entry))) __files.push(__abs)
  }

  return __files

}

/**
 * @description verify that one Next.js candidate references exactly one deployment and only existing static assets
 * @param {string} build_root - absolute or working-directory-relative Next.js build directory
 * @returns {next_build_integrity}
 */
export function verify_next_build_integrity(build_root: string): next_build_integrity {

  const __root           = path.resolve(build_root)
  const __server_app     = path.join(__root, 'server', 'app')
  const __rendered       = __collect_rendered_files(__server_app)
  const __deployment_ids = new Set<string>()
  const __static_assets  = new Set<string>()

  if (!existsSync(path.join(__root, 'BUILD_ID'))) {
    throw new Error(`Next.js build integrity failed: BUILD_ID is missing from ${__root}`)
  }
  if (__rendered.length === 0) {
    throw new Error(`Next.js build integrity failed: no rendered artifacts found under ${__server_app}`)
  }

  for (const __file of __rendered) {
    const __content = readFileSync(__file, 'utf8')
    for (const __match of __content.matchAll(__deployment_id_re)) __deployment_ids.add(__match[1])
    for (const __match of __content.matchAll(__static_asset_re)) {
      __static_assets.add(decodeURIComponent(__match[1]))
    }
  }

  if (__deployment_ids.size !== 1) {
    const __ids = [...__deployment_ids].sort().join(', ') || 'none'
    throw new Error(`Next.js build integrity failed: expected one deployment ID, found ${__deployment_ids.size} (${__ids})`)
  }
  if (__static_assets.size === 0) {
    throw new Error('Next.js build integrity failed: no static assets were referenced by rendered artifacts')
  }

  const __missing = [...__static_assets]
    .filter(__asset => !existsSync(path.join(__root, 'static', __asset)))
    .sort()
  if (__missing.length > 0) {
    throw new Error(`Next.js build integrity failed: ${__missing.length} referenced static asset(s) are missing: ${__missing.slice(0, 10).join(', ')}`)
  }

  return {
    deployment_id : [...__deployment_ids][0],
    rendered_files: __rendered.length,
    static_assets : __static_assets.size,
  }

}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const __result = verify_next_build_integrity(process.argv[2] ?? '.next.new')
  if (process.argv.includes('--deployment-id-only')) {
    process.stdout.write(__result.deployment_id)
  } else {
    console.log(`[ - NEXT BUILD INTEGRITY - ] deployment=${__result.deployment_id} rendered=${__result.rendered_files} static=${__result.static_assets}`)
  }
}
