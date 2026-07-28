// - removes orphan rows left behind when a selftest run is killed mid-flight.  - \\
// - scoped strictly to the fixed selftest identifiers, nothing else.           - \\

import { get_supabase } from '@core/database/supabase'

const __slug        = '__selftest-inv'
const __invite_code = '__selftestcode'
const __acct_name   = '__selftest_invite__'
const __proj_name   = '__selftest_invite_project__'

async function main(): Promise<void> {

  const sb = get_supabase()

  const { data: cfg } = await sb.from('invite_reward_configs').select('project_id').eq('slug', __slug)
  const pids          = (cfg ?? []).map((r: { project_id: string }) => r.project_id)
  console.log('[ - CLEANUP - ] orphan configs:', pids.length)

  await sb.from('invite_links').delete().eq('invite_code', __invite_code)
  await sb.from('invite_reward_configs').delete().eq('slug', __slug)

  for (const pid of pids) {
    await sb.from('invite_wallet_ledger').delete().eq('project_id', pid)
    await sb.from('users').delete().eq('project_id', pid)
  }

  const { data: projs } = await sb.from('projects').select('id, owner_id').eq('name', __proj_name)
  for (const p of (projs ?? []) as { id: string, owner_id: string }[]) {
    await sb.from('projects').delete().eq('id', p.id)
  }

  const { data: accts } = await sb.from('accounts').select('id').eq('username', __acct_name)
  for (const a of (accts ?? []) as { id: string }[]) {
    await sb.from('accounts').delete().eq('id', a.id)
  }

  console.log('[ - CLEANUP - ] done projects=' + (projs ?? []).length + ' accounts=' + (accts ?? []).length)
  process.exit(0)
}

main().catch((e) => {
  console.log('ERROR:', JSON.stringify(e, Object.getOwnPropertyNames(e)))
  process.exit(1)
})
