// - shared auth-flow return shape used by the key resolver and downstream auth controllers - \\
// - the legacy license_keys table was removed in migration 015; this file remains for the - \\
// - normalized lookup result shape only (built from users + unused_keys + script meta) - \\

import type { key_status } from '@/models/idx/licensing.models'

export interface key_lookup_result {
  id            : string
  project_id    : string
  label         : string
  status        : key_status
  hwid          : string | null
  discord_id    : string | null   // - resolved user's discord id (null for unclaimed/unused-key path) - \\
  total_exec    : number
  key_expire    : number | null   // - unix seconds; null = permanent - \\
  ban_reason    : string | null
  ban_until     : number | null   // - unix seconds; null = permanent or unbanned - \\
  script_name   : string
  script_version: string
  dev_consoles  : boolean
  fast_mode     : boolean
  heartbeat     : boolean
}
