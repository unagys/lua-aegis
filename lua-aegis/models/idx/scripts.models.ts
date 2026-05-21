// - script and project record types - \\

export type script_status = 'active' | 'inactive' | 'draft'

export interface script_record {
  id              : string
  project_id      : string
  name            : string
  status          : script_status
  version         : string
  file_path       : string | null
  file_size_bytes : number | null
  checksum        : string | null
  ffa_mode        : boolean
  heartbeat       : boolean
  performance_mode: boolean
  fast_mode       : boolean
  updated_at      : string
  uuid            : string
  created_at      : string
}

export interface project_record {
  id        : string
  owner_id  : string
  name      : string
  uuid      : string
  created_at: string
  updated_at: string
}
