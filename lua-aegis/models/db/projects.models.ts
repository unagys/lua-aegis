// - projects and scripts DB row interfaces - \\

export interface project_settings {
  instance_limit        : number
  rbx_account_limit     : number
  hwid_reset_cd_h       : number
  allow_hwid_reset      : boolean
  allow_hwid_cloned_keys: boolean
  allow_multiple_keys   : boolean
  hwidless              : boolean
  delete_expired_keys   : boolean
  exec_logs_wh          : string | null
  alert_logs_wh         : string | null
  deploy_logs_wh        : string | null
}

export const __default_settings: project_settings = {
  instance_limit        : 10,
  rbx_account_limit     : 10,
  hwid_reset_cd_h       : 24,
  allow_hwid_reset      : true,
  allow_hwid_cloned_keys: false,
  allow_multiple_keys   : false,
  hwidless              : false,
  delete_expired_keys   : false,
  exec_logs_wh          : null,
  alert_logs_wh         : null,
  deploy_logs_wh        : null,
}

export interface project_row {
  id         : string
  owner_id   : string
  name       : string
  description: string | null
  settings   : project_settings
  created_at : string
  updated_at : string
}

export interface script_row {
  id                   : string
  project_id           : string
  name                 : string
  version              : string
  status               : 'active' | 'inactive' | 'draft'
  ffa_mode             : boolean
  dev_consoles         : boolean
  heartbeat            : boolean
  fast_mode            : boolean
  auto_sec_update      : boolean
  file_path            : string | null
  file_size_bytes      : number | null
  checksum             : string | null
  // - wrap-once artifacts: populated at upload time by wrap_script_static. the delivery path     - \\
  // - reads obfuscated_file_path first (luraph, future) and falls back to wrapped_file_path.       - \\
  wrapped_file_path    : string | null
  wrapped_file_size    : number | null
  wrapped_checksum     : string | null
  obfuscated_file_path : string | null
  obfuscated_file_size : number | null
  // - obf_format: 1 = legacy (cdn_key-decrypted blob) · 2 = server per-session re-keyed inner core. - \\
  // - obf_build: per-build tag; server derives inner key IK from it (never stored). null = legacy.   - \\
  obf_format           : number
  obf_build            : string | null
  injection_id         : string | null
  // - constant-weave (C1.a): obf_weave = the script's string literals are session-key WOVEN (wrapper - \\
  // - carries a __uw decoder + sentinel; the loader supplies W via /start field g). weave_id = stable - \\
  // - per-script label for W = HMAC(BS,'weavev1:'+weave_id). false/null = un-woven ("Need Update").    - \\
  obf_weave            : boolean
  weave_id             : string | null
  // - graceful env-logger leak gate (P0.2): true = this woven blob was built with the SECURE         - \\
  // - local-__uw delivery (LUA_AEGIS_WEAVE_LOCAL_UW), so the loader must NOT publish getgenv().__uw   - \\
  // - for it (leak closed). false = legacy getgenv-bridge blob → loader still publishes (no break)    - \\
  // - until re-upload. DB column DEFAULT false; set true by obfuscate_and_store when weaving w/ flag. - \\
  weave_local_uw       : boolean
  // - LGS_INIT pre-init: developer-authored Luau extracted from the TOP of the uploaded source. runs   - \\
  // - BEFORE loader auth (anti-cheat bypass / key UI), delivered as a bsdata slot + loadstring'd by the - \\
  // - loader at run() start. NEVER woven/wrapped/obfuscated. '' = none. DB column NOT NULL DEFAULT ''.   - \\
  preinit_code         : string
  // - script-wide scheduled restart (independent of session count). per-session metadata.kick_at - \\
  // - is still written for runtime enforcement; this is the dashboard's source of truth.          - \\
  scheduled_restart_at : number | null
  scheduled_restart_key: string | null
  // - lifetime exec counter, atomically incremented on every exec (FFA + whitelisted). NOT NULL default 0. - \\
  total_executions     : number
  created_at           : string
  updated_at           : string
}

export interface project_with_scripts extends project_row {
  scripts: script_row[]
}
