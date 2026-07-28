// - one-shot schema probe for the invite-rewards feature (migrations 125 + 126). read-only. prints     - \\
// - which tables / columns / functions already exist in the target database.                            - \\
import { readFileSync } from 'node:fs'
import pg from 'pg'

const env_file = readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
const db_url   = env_file.split('\n').find(l => l.startsWith('DATABASE_URL='))?.slice('DATABASE_URL='.length).trim().replace(/^"|"$/g, '')
if (!db_url) { console.log('ERROR: no DATABASE_URL'); process.exit(1) }

const pool = new pg.Pool({ connectionString: db_url, ssl: { rejectUnauthorized: false }, max: 1 })

async function main() {

  const tables = await pool.query(`select table_name from information_schema.tables where table_schema='public' and table_name in ('invite_reward_configs','invite_links','invite_attributions','invite_reward_ledger','invite_wallets','invite_wallet_ledger','invite_payouts') order by 1`)
  console.log('TABLES:', tables.rows.map(r => r.table_name).join(', ') || '(none)')

  const cols = await pool.query(`select column_name from information_schema.columns where table_schema='public' and table_name='invite_reward_configs' order by ordinal_position`)
  console.log('CONFIG COLS:', cols.rows.map(r => r.column_name).join(', ') || '(none)')

  const fns = await pool.query(`select p.proname, pg_get_function_identity_arguments(p.oid) args from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('invite_try_qualify','invite_wallet_redeem','invite_payout_request','invite_payout_settle','invite_leaderboard') order by 1`)
  console.log('FUNCTIONS:', fns.rows.map(r => `${r.proname}(${r.args})`).join(' | ') || '(none)')

}

main().then(() => pool.end()).catch(e => { console.log('ERROR:', JSON.stringify(e, Object.getOwnPropertyNames(e)).slice(0, 500)); process.exit(1) })
