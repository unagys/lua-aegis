// - inspect_luraph_node — dump available luraph nodes and their options.                          - \\
// - run: `npx tsx scripts/inspect_luraph_node.ts`                                                    - \\
// -                                                                                                   - \\
// - use this to see exact `choices` for DROPDOWN options (TARGET_VERSION, OPTIMIZATION_LEVEL, etc).    - \\
// - then override via LURAPH_OPTIONS='{"TARGET_VERSION":"<exact value>"}' in .env if defaults rejected. - \\

import { existsSync, readFileSync } from 'node:fs'
import { resolve }                  from 'node:path'

// !!! ENV LOADING !!! \\

function __load_env_file(rel_path: string): boolean {

  const __path = resolve(process.cwd(), rel_path)
  if (!existsSync(__path)) return false

  const __raw = readFileSync(__path, 'utf8')
  for (const line of __raw.split(/\r?\n/)) {
    const __m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!__m) continue
    let __val = __m[2]
    if ((__val.startsWith('"') && __val.endsWith('"')) ||
        (__val.startsWith("'") && __val.endsWith("'"))) {
      __val = __val.slice(1, -1)
    }
    if (process.env[__m[1]] === undefined) process.env[__m[1]] = __val
  }
  return true

}

const __mode = process.env.NODE_ENV ?? 'development'
for (const __f of ['.env.local', `.env.${__mode}.local`, `.env.${__mode}`, '.env']) {
  __load_env_file(__f)
}

// !!! INSPECT !!! \\

import { Luraph } from 'luraph'

async function main() {

  const key = process.env.LURAPH_API_KEY
  if (!key) {
    console.error('[ - INSPECT - ] LURAPH_API_KEY not set; aborting')
    process.exit(1)
  }

  const client                  = new Luraph(key)
  const { nodes, recommendedId } = await client.getNodes()

  console.log(`[ - INSPECT - ] recommended node: ${recommendedId ?? '(none)'}`)
  console.log('')

  for (const [node_id, node] of Object.entries(nodes)) {

    console.log(`=== node: ${node_id} (cpu=${node.cpuUsage}%) ===`)

    for (const [opt_id, info] of Object.entries(node.options)) {
      console.log(`  ${opt_id}`)
      console.log(`    name        : ${info.name}`)
      console.log(`    type        : ${info.type}`)
      console.log(`    tier        : ${info.tier}`)
      console.log(`    required    : ${info.required}`)
      if (info.choices && info.choices.length > 0) {
        console.log(`    choices     : ${JSON.stringify(info.choices)}`)
      }
      if (info.dependencies) {
        console.log(`    dependencies: ${JSON.stringify(info.dependencies)}`)
      }
    }
    console.log('')

  }

}

main().catch((e) => {
  console.error('[ - INSPECT - ] fatal:', e)
  process.exit(1)
})
