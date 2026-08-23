import { a7mc_get_keys } from '@core/auth/a7mc_keys'
import { a7mc_get_config } from '@core/auth/a7mc_config'
import { get_redis } from '@core/cache/redis'

async function run(): Promise<void> {

  const __config = a7mc_get_config()
  await a7mc_get_keys()
  const __redis = get_redis()
  if (!__redis) throw new Error('A7MC Redis is required')
  try {
    if (await __redis.ping() !== 'PONG') throw new Error('A7MC Redis preflight failed')
  } finally {
    await __redis.quit().catch(() => {})
  }
  console.log(`[ - A7MC - ] secret files, signing metadata, Redis, and ${__config.scripts.size} script allowlist entries verified`)

}

run().catch(error => {
  console.error('[ - A7MC - ] startup preflight failed:', (error as Error).message)
  process.exit(1)
})
