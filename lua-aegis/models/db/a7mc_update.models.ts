import type { a7mc_release_principal } from '@core/auth/a7mc_release_oidc'

export type a7mc_update_purpose = 'app' | 'bootstrapper'
export type a7mc_update_kind = 'app_exe' | 'app_core' | 'bootstrapper_exe'
export type a7mc_update_principal = Pick<a7mc_release_principal, 'repository_id' | 'owner_id' | 'source_sha' | 'workflow_sha' | 'run_id' | 'run_attempt'>

export interface a7mc_update_reserve_request {
  schema                          : 'a7mc-update-reserve/1'
  purpose                         : a7mc_update_purpose
  script_id                       : string
  semver                          : string
  version_label                   : string
  build_id                        : string
  core_build_id_or_empty           : string
  source_sha                      : string
  min_bootstrap_semver             : string
  publisher_policy                : 'free'
  runtime_auth_release_id_or_empty : ''
  runtime_auth_build_id_or_empty   : string
}

export interface a7mc_update_reservation_row {
  release_id               : string
  auth_release_id          : string
  deployment_reservation_id: string
  project_id               : string
  script_id                : string
  purpose                  : a7mc_update_purpose
  semver                   : string
  version_label            : string
  build_id                 : string
  auth_build_id            : string
  binding_hash             : string
  core_release_id          : string | null
  source_sha               : string
  min_bootstrap_semver     : string
  principal                : a7mc_update_principal
  status                   : 'reserved' | 'preparing' | 'owner' | 'revoked'
  created_at               : string
  expires_at               : string
}

export interface a7mc_update_grant_row {
  id          : string
  release_id  : string
  artifact_id : string
  kind        : a7mc_update_kind
  size        : string
  sha256      : string
  staging_key : string
  expires_at  : string
  created_at  : string
}

export interface a7mc_update_artifact_row {
  id        : string
  release_id: string
  grant_id  : string
  kind      : a7mc_update_kind
  size      : string
  sha256    : string
  final_key : string
  created_at: string
}

export interface a7mc_update_deployment_row {
  id                 : string
  release_id         : string
  auth_release_id    : string
  script_id          : string
  purpose            : a7mc_update_purpose
  sequence           : string
  state              : 'preparing' | 'owner' | 'public' | 'revoked'
  created_at_s       : string
  manifest_raw       : string | null
  manifest_hash      : string | null
  manifest_kid       : string | null
  manifest_sig       : string | null
  delegation_raw     : string | null
  delegation_root_kid: string | null
  delegation_root_sig: string | null
  revoked_at         : string | null
  created_at         : string
}

export interface a7mc_update_operation {
  principal      : a7mc_update_principal
  idempotency_key: string
  request_hash   : Buffer
}

export interface a7mc_update_result {
  decision   : 'allow' | 'receipt' | 'conflict' | 'denied' | 'expired' | 'release_revoked'
  reservation?: a7mc_update_reservation_row
  deployment ?: a7mc_update_deployment_row
  grants     ?: a7mc_update_grant_row[]
  receipt    ?: Record<string, unknown>
}

export interface a7mc_update_grant_input extends a7mc_update_operation {
  release_id : string
  grant_id   : string
  artifact_id: string
  kind       : a7mc_update_kind
  size       : string
  sha256     : Buffer
  expires_at : string
  receipt    : Record<string, unknown>
}

export interface a7mc_update_finalize_input extends a7mc_update_operation {
  release_id               : string
  deployment_reservation_id: string
  artifact_grant_ids       : string[]
}

export interface a7mc_update_commit_input extends a7mc_update_finalize_input {
  artifacts: Array<{ grant_id: string; size: string; sha256: Buffer; final_key: string }>
  manifest_raw       : Buffer
  manifest_hash      : Buffer
  manifest_kid       : string
  manifest_sig       : Buffer
  delegation_raw     : Buffer
  delegation_root_kid: string
  delegation_root_sig: Buffer
  receipt            : Record<string, unknown>
}
