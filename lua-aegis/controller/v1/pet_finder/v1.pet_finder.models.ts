// - Pet Finder v1 shared types. the in-game hub reports the wild pets in its own Roblox server   - \\
// - (sync, write-on-GET) and queries other servers that currently hold a target pet (get). data   - \\
// - lives ONLY in Redis with a ~120s TTL — see core/cache/pet_finder_store.ts.                     - \\

// !!! WIRE — DECRYPTED PAYLOADS !!! \\

// - one pet as the hub reports it. name = display name, tier = rarity label. both are free-text   - \\
// - from the game, so the store normalizes + hashes them before they ever become a Redis key.     - \\
// - price = the wild-pet buy cost (PetData.BasePrice), optional — display only, never indexed.     - \\
export interface pet_entry {
  name  : string
  tier  : string
  price?: number
}

// - decoded body of GET /api/v1/pet_finder/sync (inside the sealed `d` param). game_id is the Roblox  - \\
// - UniverseId (game.GameId) — the SCOPE key. place_id is kept only as the teleport target, because a   - \\
// - single game (one game_id) is served by MANY place_ids, so scoping by place_id splits one game into  - \\
// - disjoint buckets and players never see each other.                                                  - \\
export interface pf_sync_body {
  job_id     : string
  game_id    : number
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
  game_id      : number    // - scope key (UniverseId) — indexes + query + fanout key on this - \\
  place_id     : number    // - teleport target only (TeleportToPlaceInstance)               - \\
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

// !!! WEBSOCKET WIRE — sealed frames (super-realtime transport) !!! \\

// - both directions seal the SAME way as the HTTP `d` param (AK1 + signed envelope via pf_seal /   - \\
// - pf_open), so the WS frames inherit the HTTP path's tamper-evidence + replay defense. the only   - \\
// - addition is a `t` discriminator on the inner body so one socket can carry sync + find + push.   - \\

// - inbound CLIENT → SERVER frame bodies (after pf_open with scope 'pf_ws'). the hub seals each     - \\
// - with a fresh nonce, so every frame is single-use even on a long-lived socket.                   - \\
export interface pf_ws_hello_frame {
  t: 'hello'
}

export interface pf_ws_sync_frame {
  t          : 'sync'
  job_id     : string
  game_id    : number
  place_id   : number
  players    : number
  max_players: number
  pets       : pet_entry[]
}

// - subscribe = live-find: server replies with an initial `result` snapshot, then PUSHES `match`    - \\
// - frames as other servers in the same place report a matching pet. query = one-shot find (no push). - \\
export interface pf_ws_subscribe_frame {
  t           : 'subscribe'
  rid         : string
  names      ?: string[]
  tiers      ?: string[]
  exclude_job?: string
  max        ?: number
  max_age    ?: number
}

export interface pf_ws_query_frame {
  t           : 'query'
  rid         : string
  names      ?: string[]
  tiers      ?: string[]
  exclude_job?: string
  max        ?: number
  max_age    ?: number
}

export interface pf_ws_unsubscribe_frame {
  t: 'unsubscribe'
}

// - ping = client keepalive (server replies pong). pong = client's reply to the server's 25s ping. - \\
export interface pf_ws_ping_frame {
  t: 'ping'
}

export interface pf_ws_pong_frame {
  t: 'pong'
}

export type pf_ws_inbound_frame =
  | pf_ws_hello_frame
  | pf_ws_sync_frame
  | pf_ws_subscribe_frame
  | pf_ws_query_frame
  | pf_ws_unsubscribe_frame
  | pf_ws_ping_frame
  | pf_ws_pong_frame

// - the cross-node fanout event published on the `pf:rt` Redis channel whenever a server syncs. the - \\
// - hashes are precomputed so a subscriber node can match WITHOUT refetching the record — it only    - \\
// - fetches the full row when a target intersects (then pushes it as a `match`).                     - \\
export interface pf_rt_sync_event {
  game_id     : number    // - scope key the subscriber buckets on (was place_id) - \\
  job_id      : string
  name_hashes : string[]
  tier_hashes : string[]
}
