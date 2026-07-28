import { store_gateways_by_account } from '@core/database/dal/store'
import { read_gateway_creds,
         gateway_creds_state }       from '@/controller/v3/store/_store_common'
import { has_master_key }            from '@core/security/discord_token_cipher'

// - read-only probe: can the configured master key decrypt the stored gateway credentials? - \\
// - prints field names and value lengths only, never secret values.                        - \\

const __account_id = process.argv[2] || 'b4e3d831-0677-435a-ba5d-d9ccbe386488'

async function main(): Promise<void> {

  console.log('[ - PROBE - ] master_key_present =', has_master_key())

  const rows = await store_gateways_by_account(__account_id)
  console.log('[ - PROBE - ] gateway_rows =', rows.length)

  for (const row of rows) {
    const state = gateway_creds_state(row)
    const creds = read_gateway_creds(row)
    const shape = creds
      ? Object.keys(creds).map(k => `${k}(len=${String(creds[k] ?? '').length})`).join(', ')
      : '-'
    console.log(`[ - PROBE - ] gateway=${row.gateway} mode=${row.mode} enabled=${row.enabled} state=${state} fields=[${shape}]`)
  }

  process.exit(0)

}

main().catch(err => { console.error('[ - PROBE - ] failed', err); process.exit(1) })
