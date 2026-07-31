// - live round-trip for the game-kick pipeline: writes kicks exactly like the v9 heartbeat does, - \\
// - reads them back through the same reader the analytics controller uses, then cleans up. this   - \\
// - covers what the unit tests cannot: the real Redis list, its cap, and the sanitisers.           - \\

import * as exec_log from '@core/cache/exec_log'
import { get_redis }  from '@core/cache/redis'

const __script_uuid = '00000000-0000-4000-8000-00000000dead'
const __wait_ms     = 400

/**
 * @description small sleep so the fire-and-forget writes land before the read.
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms: number): Promise<void> {

  return new Promise(resolve => setTimeout(resolve, ms))

}

/**
 * @description write a fixed set of kicks, read them back, and assert shape + sanitising.
 * @returns {Promise<void>}
 */
async function main(): Promise<void> {

  if (process.env.NODE_ENV === 'production') {
    throw new Error('destructive Redis selftest blocked in production')
  }

  const __redis = get_redis()
  if (!__redis) throw new Error('redis unavailable — start redis before running this selftest')

  await __redis.del(`gkicklog:${__script_uuid}`)

  exec_log.record_game_kick(__script_uuid, {
    place_id  : 606849621,
    place_name: 'Jailbreak',
    message   : 'AFK for too long — rejoin to keep playing',
    error_code: '267',
    kicked_by : 'server',
  })
  exec_log.record_game_kick(__script_uuid, {
    place_id  : 606849621,
    place_name: 'Jailbreak',
    message   : 'AFK for too long — rejoin to keep playing',
    error_code: '267',
    kicked_by : 'server',
  })
  exec_log.record_game_kick(__script_uuid, {
    place_id  : 292439477,
    place_name: 'Phantom Forces',
    message   : 'x'.repeat(1200),
    error_code: null,
    kicked_by : 'client',
  })
  // - must be dropped: an empty message carries nothing chartable. - \\
  exec_log.record_game_kick(__script_uuid, {
    place_id  : 1,
    place_name: 'Empty',
    message   : '',
    error_code: '268',
    kicked_by : 'client',
  })

  await sleep(__wait_ms)

  const __rows = await exec_log.read_game_kicks(__script_uuid, 30)
  console.log(`[ - KICK_PIPELINE - ] rows read back: ${__rows.length}`)

  if (__rows.length !== 3) throw new Error(`expected 3 rows (empty message dropped), got ${__rows.length}`)

  const __long = __rows.find(r => r.place_id === 292439477)
  if (!__long) throw new Error('client kick row missing')
  if (__long.message.length > 300) throw new Error(`message not capped: ${__long.message.length}`)
  if (__long.kicked_by !== 'client') throw new Error('origin not preserved')

  const __afk = __rows.filter(r => r.message.startsWith('AFK for too long'))
  if (__afk.length !== 2) throw new Error(`expected the repeated kick twice, got ${__afk.length}`)
  if (__afk[0].error_code !== '267') throw new Error('roblox error code not preserved')

  for (const __row of __rows) console.log(`[ - KICK_PIPELINE - ] ${__row.kicked_by} · ${__row.place_name} (${__row.place_id}) · code=${__row.error_code} · ${__row.message.slice(0, 48)}`)

  await __redis.del(`gkicklog:${__script_uuid}`)
  console.log('[ - KICK_PIPELINE - ] all checks passed')

  process.exit(0)

}

main().catch(err => {

  console.error(`[ - KICK_PIPELINE - ] FAILED: ${(err as Error).message}`)
  process.exit(1)

})
