export interface a7mc_signing_key_row {
  kid         : string
  spki_der    : string
  state       : 'staged' | 'active' | 'retired' | 'revoked'
  activated_at: string | null
  retired_at  : string | null
  created_at  : string
}

export interface a7mc_release_row {
  id                 : string
  script_id          : string
  build_id           : string
  cipher_hash        : string
  plain_hash         : string
  core_nonce         : string
  core_tag           : string
  ciphertext_size    : number
  kek_kid            : string
  import_request_id  : string
  dek_commitment     : string
  sealed_dek         : string
  sealed_dek_iv      : string
  sealed_dek_tag     : string
  client_version     : string
  min_client_version : string
  status             : 'staged' | 'active' | 'revoked'
  revoked_at         : string | null
  created_at         : string
}

export interface a7mc_device_row {
  id               : string
  user_id          : string
  project_id       : string
  script_id        : string
  sign_spki        : string
  wrap_spki        : string
  sign_thumbprint  : string
  wrap_thumbprint  : string
  attestation_state: 'claimed' | 'attested'
  generation       : number
  revoked_at       : string | null
  created_at       : string
  updated_at       : string
}

export interface a7mc_session_row {
  id                    : string
  user_id               : string | null
  project_id            : string
  script_id             : string
  release_id            : string
  entitlement_source    : 'users' | 'unused_keys'
  entitlement_key_hash  : string
  device_id             : string | null
  challenge             : string
  sealed_pre_secret     : string
  sealed_pre_secret_iv  : string
  sealed_pre_secret_tag : string
  sealed_license        : string
  sealed_license_iv     : string
  sealed_license_tag    : string
  sealed_session_secret : string | null
  sealed_session_iv     : string | null
  sealed_session_tag    : string | null
  claimed_sign_spki     : string
  claimed_wrap_spki     : string
  client_version        : string
  build_id              : string
  cipher_hash           : string
  generation            : number
  last_sequence         : number
  last_lease_hash       : string | null
  receipt_op            : 'init' | 'start' | 'refresh' | null
  receipt_request_hash  : string | null
  receipt_response_bytes: string | null
  receipt_http_status   : number | null
  receipt_expires_at    : string | null
  state                 : 'initialized' | 'active' | 'revoked' | 'expired'
  lease_expires_at      : string
  created_at            : string
  activated_at          : string | null
  revoked_at            : string | null
}

export interface a7mc_transition_row {
  decision  : string
  device_id?: string | null
  generation: string | null
}
