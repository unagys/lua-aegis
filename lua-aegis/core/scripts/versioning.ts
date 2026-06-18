import { randomUUID }              from 'node:crypto'
import * as projects              from '@core/database/dal/projects'
import * as versions_dal          from '@core/database/dal/script_versions'
import * as account_registry      from '@core/database/dal/account_registry'
import { plan_max_script_versions } from '@/lib/plan_limits'
import { script_version_key,
         r2_copy,
         delete_script_file,
         invalidate_script_file } from '@core/storage/r2'
import type { script_version_row } from '@/models/db'

// - script versioning orchestration. a snapshot stores ONLY the obfuscated (Luraph) blob — never raw - \\
// - source — plus the metadata tuple the v9 serve path needs to reproduce that exact version. used by - \\
// - the create/update controllers (snapshot on new .lua upload) and the restore endpoint (append-only). - \\

// - the deterministic live obfuscated key (mirror of r2.upload_obfuscated_file). a restore copies a   - \\
// - version's blob back over this key; the row's obfuscated_file_path already points here.            - \\
function __live_obfuscated_key(project_id: string, script_id: string): string {

  return `scripts/obfuscated/${project_id}/${script_id}.lua`

}

/**
 * @description snapshot the script's CURRENT obfuscated artifact as a new version, then ring-buffer
 *   prune to the owner's plan cap. no-op (returns null) when the plan keeps no versions, when the
 *   script has no obfuscated blob yet, or when the row does not belong to the given project. uses a
 *   server-side R2 copy only — raw source is never read or written.
 * @param {string} owner_id
 * @param {string} project_id
 * @param {string} script_id
 * @returns {Promise<script_version_row | null>} the new snapshot, or null when skipped
 */
export async function snapshot_current_version(
  owner_id  : string,
  project_id: string,
  script_id : string,
): Promise<script_version_row | null> {

  const cap = plan_max_script_versions((await account_registry.registry_by_uuid(owner_id))?.plan ?? 'free')
  if (cap <= 0) return null

  // - read the fresh row (cache reseeded by obfuscate_and_store). only a real obfuscated blob is snapshot-able. - \\
  const row = await projects.script_by_id(script_id)
  if (!row || row.project_id !== project_id || !row.obfuscated_file_path) return null

  const next_seq   = (await versions_dal.versions_max_seq(script_id, project_id)) + 1
  const version_id = randomUUID()
  const dst_key    = script_version_key(project_id, script_id, version_id)

  // - server-side copy the live obfuscated blob into a per-version key (no download round-trip). - \\
  await r2_copy(row.obfuscated_file_path, dst_key)

  let inserted: script_version_row
  try {
    inserted = await versions_dal.version_insert({
      id            : version_id,
      script_id,
      project_id,
      owner_id,
      version_seq   : next_seq,
      obf_path      : dst_key,
      obf_size      : row.obfuscated_file_size,
      obf_format    : row.obf_format,
      obf_build     : row.obf_build,
      obf_weave     : row.obf_weave,
      weave_id      : row.weave_id,
      weave_local_uw: row.weave_local_uw,
      note          : null,
    })
  } catch (e) {
    // - row insert failed after the blob was copied → best-effort delete the orphan blob. - \\
    await delete_script_file(dst_key).catch(() => {})
    throw e
  }

  // - ring buffer: drop snapshots beyond the plan cap + delete their now-orphaned R2 blobs (parallel). - \\
  const pruned = await versions_dal.versions_prune(script_id, project_id, cap)
  await Promise.all(pruned.map(key => delete_script_file(key).catch(() => {})))

  return inserted

}

/**
 * @description restore a version: copy its obfuscated blob back over the live obfuscated key, restore
 *   the serve-metadata tuple onto the scripts row, then snapshot the result as a NEW version (append-
 *   only, so redo stays possible). NO re-obfuscation — reuses the stored blob, so it costs no quota
 *   and never touches raw source. caller MUST have already verified ownership of the version row.
 * @param {{ owner_id: string; project_id: string; script_id: string; version: script_version_row }} args
 * @returns {Promise<void>}
 */
export async function restore_version(args: {
  owner_id  : string
  project_id: string
  script_id : string
  version   : script_version_row
}): Promise<void> {

  const { owner_id, project_id, script_id, version } = args
  const live_key = __live_obfuscated_key(project_id, script_id)

  // - copy the snapshot blob back over the deterministic live key, then bust the blob cache so the   - \\
  // - delivery hot path re-fetches the restored bytes instead of the stale cached copy.              - \\
  await r2_copy(version.obf_path, live_key)
  invalidate_script_file(live_key)

  // - restore the serve-metadata tuple onto the scripts row (this also invalidates + reseeds the     - \\
  // - script row cache). ffa_mode / heartbeat / fast_mode are LIVE settings — left untouched.        - \\
  await projects.script_set_obfuscated_artifacts(script_id, project_id, {
    obfuscated_file_path: live_key,
    obfuscated_file_size: version.obf_size ?? 0,
    obf_format          : version.obf_format,
    obf_build           : version.obf_build,
    obf_weave           : version.obf_weave,
    weave_id            : version.weave_id,
    weave_local_uw      : version.weave_local_uw,
  })

  // - append-only: record the restored state as the newest version so a later redo can return here. - \\
  await snapshot_current_version(owner_id, project_id, script_id)

}
