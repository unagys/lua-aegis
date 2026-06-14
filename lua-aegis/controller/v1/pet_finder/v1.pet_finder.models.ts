// - Pet Finder v1 shared types. the in-game hub reports the wild pets in its own Roblox server   - \\
// - (sync, write-on-GET) and queries other servers that currently hold a target pet (get). data   - \\
// - lives ONLY in Redis with a ~120s TTL — see core/cache/pet_finder_store.ts.                     - \\

// !!! WIRE — DECRYPTED PAYLOADS !!! \\

// - one pet as the hub reports it. name = display name, tier = rarity label. both are free-text   - \\
// - from the game, so the store normalizes + hashes them before they ever become a Redis key.     - \\
export interface pet_entry {
  name: string
  tier: string
}

// - decoded body of GET /api/v1/pet_finder/sync (inside the sealed `d` param). - \\
export interface pf_sync_body {
  job_id     : string
  place_id   : number
  players    : number
  max_players: number
  pets       : pet_entry[]
}

// - decoded body of GET /api/v1/pet_finder/get. names/tiers are optional; a server matches when it - \\
// - holds at least one pet whose name ∈ names OR tier ∈ tiers. exclude_job drops the caller's own. - \\
export interface pf_get_body {
  names      ?: string[]
  tiers      ?: string[]
  exclude_job?: string
  max        ?: number
  max_age    ?: number
}

// !!! REDIS STORAGE SHAPE !!! \\

// - what we persist per job_id at `pf:srv:<job_id>` (JSON string, EX 120). updated_at_ms is the    - \\
// - server-side write time used to compute `age` and to scope the freshness window on get.         - \\
export interface pet_server_record {
  job_id       : string
  place_id     : number
  players      : number
  max_players  : number
  pets         : pet_entry[]
  updated_at_ms: number
}

// !!! RESPONSE SHAPE (inner, before sealing) !!! \\

// - one matched server in the get response. age = seconds since the server last synced. - \\
export interface pet_server_result {
  job_id     : string
  place_id   : number
  players    : number
  max_players: number
  pets       : pet_entry[]
  age        : number
}

// - sealed inner payloads the hub decodes via aegis_open. - \\
export interface pf_sync_response {
  ok: boolean
}

export interface pf_get_response {
  servers: pet_server_result[]
}
