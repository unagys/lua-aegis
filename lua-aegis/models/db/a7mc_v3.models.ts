import type { a7mc_release_row, a7mc_session_row, a7mc_transition_row } from '@/models/db/a7mc.models'

export interface a7mc_auth_release_row {
  id                : string
  script_id         : string
  purpose           : 'runtime' | 'bootstrapper'
  build_id          : string
  binding_hash      : string
  core_release_id   : string | null
  min_client_version: string
  status            : 'staged' | 'active' | 'revoked'
  revoked_at        : string | null
  created_at        : string
}

export interface a7mc_client_release_row {
  id             : string
  script_id      : string
  auth_release_id: string
  build_id       : string
  client_version : string
  source_commit  : string
  status         : 'staged' | 'active' | 'revoked'
  revoked_at     : string | null
  created_at     : string
}

export interface a7mc_v3_release_row {
  auth_release  : a7mc_auth_release_row
  client_release: a7mc_client_release_row
  core_release  : a7mc_release_row | null
}

export interface a7mc_v3_session_row extends Omit<a7mc_session_row, 'release_id'> {
  release_id       : string | null
  auth_body_version: 3
  purpose          : 'runtime' | 'bootstrapper'
  auth_release_id  : string
  client_release_id: string
  client_build_id  : string
  hwid_hash        : string
}

export interface a7mc_v3_transition_row extends a7mc_transition_row {
  receipt_response_bytes?: string | null
  receipt_http_status?   : number | null
}
