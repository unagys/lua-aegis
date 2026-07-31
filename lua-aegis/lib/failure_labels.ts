// - owner-facing labels for the failure codes recorded by the v9 auth helpers. the raw codes are ops - \\
// - vocabulary (audit.auth_failure_reason + the tamper labels in _v9_envelope); this maps them to a   - \\
// - short label plus one actionable hint for the script analytics funnel.                             - \\

export interface fail_code_label_row {
  code : string
  label: string
  hint : string
}

// - code -> [label, hint]. keys cover every audit.auth_failure_reason plus every __TAMPER_LABELS - \\
// - value; anything unmapped falls through to the raw code with a generic hint.                   - \\
const __fail_code_labels: Record<string, readonly [string, string]> = {

  // - key lifecycle: the owner can act on all four directly. - \\
  key_invalid        : ['Key not recognised',      'The key was deleted, never existed, or the user typed it wrong.'],
  key_banned         : ['Key banned',              'Unban the key in Users if the ban was a false positive.'],
  key_expired        : ['Key expired',             'Extend the key or sell a renewal; the user cannot run until then.'],
  key_frozen         : ['Key frozen',              'Unfreeze it in Users to resume the remaining time.'],

  // - device / concurrency: driven by project settings. - \\
  hwid_mismatch      : ['Device mismatch',         'The key is bound to another device. Allow a HWID reset or enable cloned keys.'],
  binding_mismatch   : ['Session device changed',  'The device changed mid-session — usually a real tamper attempt.'],
  binding_unbound    : ['Session without binding', 'Stale session from before the binding migration; harmless once it expires.'],
  ip_roamed          : ['Network changed',         'The user moved networks mid-session. Benign unless it repeats constantly.'],

  // - client build. - \\
  outdated_loader    : ['Outdated loader',         'The user still runs an old loader file. Send them a fresh download link.'],

  // - session lifecycle. - \\
  session_expired    : ['Session expired',         'The run took longer than the session TTL, or the game froze mid-load.'],
  session_not_found  : ['Session missing',         'The loader used a session id the server no longer holds.'],

  // - throttling. - \\
  rate_limit_key     : ['Key rate limited',        'One key hammered the auth endpoint. Often a retry loop or a shared key.'],
  rate_limit_script  : ['Script rate limited',     'The whole script hit its auth ceiling. Expect this during a spike.'],

  // - wire protocol: attacker probing or a broken executor crypto implementation. - \\
  envelope_sig       : ['Bad request signature',   'A forged or re-implemented loader. Also seen on executors with broken HMAC.'],
  envelope_stale     : ['Request too old',         'The device clock is behind, or the request was replayed.'],
  envelope_future    : ['Request from the future', 'The device clock is ahead of the server.'],
  envelope_parse     : ['Malformed request',       'Not a real loader payload — usually a probing tool.'],
  nonce_replay       : ['Replayed request',        'A request was captured and re-sent. The single-use nonce blocked it.'],
  nonce_store_error  : ['Nonce store failed',      'Server-side; the request was rejected fail-closed.'],
  schema             : ['Invalid request shape',   'The body did not match the protocol — a tampered or foreign client.'],
  metrics_unavailable: ['Execution write failed',  'Server-side; the run was withheld instead of served unmetered.'],

  // - tamper labels from _v9_envelope.__TAMPER_LABELS (these arrive as failure codes too). - \\
  bootstrap_forged   : ['Forged bootstrap',        'Someone rebuilt the loader bootstrap. The device was banned.'],
  bsdata_hmac        : ['Payload tampered',        'The delivered blob was modified before it ran. The device was banned.'],
  anti_tamper        : ['Debugger detected',       'The loader found a dev console or hook. The device was banned.'],
  owner_blacklist    : ['Blacklisted by you',      'Your own script called LGS_BLACKLIST on this device.'],

  unknown            : ['Unknown failure',         'No reason was recorded for this rejection.'],

}

/**
 * @description resolve one failure code into an owner-facing label and hint. unmapped codes return the
 *   raw code as the label so a newly added reason is never hidden from the funnel.
 * @param {string} code - raw failure code as recorded by exec_log.record_fail.
 * @returns {fail_code_label_row}
 */
export function fail_code_label(code: string): fail_code_label_row {

  const __hit = __fail_code_labels[code]
  if (!__hit) return { code, label: code, hint: 'Unmapped failure code — check the operator log for detail.' }
  return { code, label: __hit[0], hint: __hit[1] }

}
