// - script_versions DB row interface — append-only snapshot of a script's obfuscated artifact.     - \\
// - a row holds ONLY the Luraph-obfuscated blob (at obf_path in R2) + the metadata tuple the v9     - \\
// - serve path needs to reproduce that version. raw source is NEVER stored here.                    - \\

export interface script_version_row {
  id            : string
  script_id     : string
  project_id    : string
  owner_id      : string
  version_seq   : number          // - monotonic per-script snapshot number (display: "Version N") - \\
  obf_path      : string          // - R2 key of this version's obfuscated blob copy - \\
  obf_size      : number | null
  obf_format    : number          // - 1 = legacy · 2 = server per-session re-keyed inner core - \\
  obf_build     : string | null   // - null for format-1 - \\
  obf_weave     : boolean
  weave_id      : string | null
  weave_local_uw: boolean
  note          : string | null   // - optional label, reserved for future use - \\
  created_at    : string
}
