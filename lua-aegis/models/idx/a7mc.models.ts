export type a7mc_op = 'init' | 'start' | 'refresh'
  | 'update_resolve' | 'update_ticket' | 'update_download' | 'update_telemetry'

export type a7mc_direction = 'c2s' | 's2c'

export type a7mc_auth_purpose = 'runtime' | 'bootstrapper'

export type a7mc_frame = [
  1,
  a7mc_op,
  a7mc_direction,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
]

export interface a7mc_transcript_input {
  host  : 'ext.luaegis.net'
  method: 'POST'
  path  : string
  frame : a7mc_frame
}

export interface a7mc_wrap_input {
  session_id       : string
  device_id        : string
  generation       : bigint
  release_id       : string
  build_id         : string
  cipher_hash      : Buffer
  plain_hash       : Buffer
  request_hash     : Buffer
  session_secret   : Buffer
  release_dek      : Buffer
  device_wrap_spki : Buffer
  lease_sequence   : bigint
  ephemeral_private: Buffer
  salt             : Buffer
  iv               : Buffer
}

export interface a7mc_wrap_result {
  ephemeral_public: Buffer
  salt            : Buffer
  iv              : Buffer
  ciphertext      : Buffer
  tag             : Buffer
}

export type a7mc_session_wrap_input = Omit<a7mc_wrap_input, 'release_dek' | 'plain_hash'>

export type a7mc_device_state = 'new' | 'known'

export type a7mc_lease_body = [
  1,
  'ext.luaegis.net',
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
]

export interface a7mc_lease_input {
  session_id       : string
  device_id        : string
  generation       : bigint
  release_id       : string
  build_id         : string
  cipher_hash      : Buffer
  plain_hash       : Buffer
  min_client_version: string
  issued_at        : bigint
  not_before       : bigint
  expires_at       : bigint
  sequence         : bigint
}

export type a7mc_lease_v2_body = [
  2,
  'ext.luaegis.net',
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  a7mc_auth_purpose,
  string,
  string,
]

export interface a7mc_lease_v2_input extends a7mc_lease_input {
  purpose          : a7mc_auth_purpose
  client_release_id: string
  client_build_id  : string
}

export type a7mc_init_request_body = [
  1,
  'a7mc-desktop',
  '1',
  string,
  string,
  string,
  string,
  'ecdsa-p256-sha256',
  string,
  'ecdh-p256',
  string,
  'claimed',
]

export type a7mc_start_request_body = [
  1,
  string,
  string,
  string,
  string,
  string,
  string,
]

export type a7mc_init_v3_request_body = [
  3,
  'a7mc-desktop',
  '1',
  string,
  string,
  string,
  string,
  'tpm-ek-sha256-v1',
  string,
  'ecdsa-p256-sha256',
  string,
  'ecdh-p256',
  string,
  'claimed',
  a7mc_auth_purpose,
  string,
  string,
]

export type a7mc_start_v3_request_body = [
  3,
  string,
  'tpm-ek-sha256-v1',
  string,
  string,
  string,
  string,
  string,
  string,
  a7mc_auth_purpose,
  string,
  string,
]

export type a7mc_refresh_request_body = [
  1,
  string,
  string,
  string,
  string,
  string,
]

export type a7mc_error_code =
  | 'BAD_REQUEST'
  | 'AUTH_DENIED'
  | 'SESSION_EXPIRED'
  | 'ENTITLEMENT_BANNED'
  | 'ENTITLEMENT_FROZEN'
  | 'ENTITLEMENT_EXPIRED'
  | 'DEVICE_REVOKED'
  | 'DEVICE_MISMATCH'
  | 'SCRIPT_DISABLED'
  | 'RELEASE_REVOKED'
  | 'DEVICE_ALREADY_BOUND'
  | 'SEQUENCE_CONFLICT'
  | 'REPLAYED_REQUEST'
  | 'CLIENT_OUTDATED'
  | 'RATE_LIMITED'
  | 'AUTH_UNAVAILABLE'

export type a7mc_error_body = [1, a7mc_error_code, boolean, string, string]

export interface a7mc_error_spec {
  status        : number
  retryable     : boolean
  retry_after_ms: number
}
