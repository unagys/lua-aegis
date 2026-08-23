import { randomUUID }                    from 'node:crypto'
import {
  a7mc_get_config,
  a7mc_script_allowed,
}                                        from '@core/auth/a7mc_config'
import {
  a7mc_load_root_kek,
  a7mc_load_signing_registry,
}                                        from '@core/auth/a7mc_keys'
import {
  a7mc_release_dek_commitment,
  a7mc_parse_release_import_args,
  a7mc_read_import_frame_fd,
  a7mc_read_release_core,
  a7mc_read_release_manifest,
  a7mc_root_kek_kid,
  a7mc_reject_release_env,
  a7mc_seal_release_dek,
  a7mc_verify_release_core,
  type a7mc_release_import_frame,
  type a7mc_release_manifest,
}                                        from '@core/auth/a7mc_release_import'
import * as a7mc_dal                     from '@core/database/dal/a7mc'
import type { a7mc_sealed }              from '@core/crypto/a7mc_seal'

interface public_details {
  release_id : string
  request_id : string
  kek_kid    : string
  current_kid: string
  next_kid   : string
}

function public_result(
  manifest: a7mc_release_manifest,
  status  : string,
  details?: public_details,
): Record<string, unknown> {

  if (details) {
    return {
      schema      : 'a7mc-release-import/1',
      status,
      release_id  : details.release_id,
      request_id  : details.request_id,
      script_id   : manifest.script_id,
      build_id    : manifest.build_id,
      cipher_hash : manifest.cipher_hash.toString('base64url'),
      plain_hash  : manifest.plain_hash.toString('base64url'),
      kek_kid     : details.kek_kid,
      current_kid : details.current_kid,
      next_kid    : details.next_kid,
    }
  }

  return {
    schema            : manifest.schema,
    status,
    release_id        : null,
    request_id        : null,
    script_id         : manifest.script_id,
    build_id          : manifest.build_id,
    algorithm         : manifest.algorithm,
    client_version    : manifest.client_version,
    min_client_version: manifest.min_client_version,
    ciphertext_size   : manifest.ciphertext_size,
    cipher_hash       : manifest.cipher_hash.toString('base64url'),
    plain_hash        : manifest.plain_hash.toString('base64url'),
    core_nonce        : manifest.core_nonce.toString('base64url'),
    core_tag          : manifest.core_tag.toString('base64url'),
    kek_kid           : null,
    current_kid       : null,
    next_kid          : null,
  }

}

async function commit_release(frame: a7mc_release_import_frame): Promise<Record<string, unknown>> {

  if (process.env.NODE_ENV !== 'production') throw new Error('A7MC release import requires NODE_ENV=production')
  if (process.env.A7MC_FIXTURE_SECRETS === '1') throw new Error('fixture secrets are forbidden for A7MC release import')
  const __config = a7mc_get_config()
  if (!a7mc_script_allowed(frame.manifest.script_id, __config)) throw new Error('A7MC release script is not allowlisted')
  const __target = await a7mc_dal.a7mc_release_target(frame.manifest.script_id)
  if (!__target) throw new Error('A7MC release requires one active script in a dedicated project')

  a7mc_verify_release_core(frame.manifest, frame.core, frame.dek)

  const __release_id = randomUUID()
  const __request_id = randomUUID()
  const __signing    = await a7mc_load_signing_registry()
  let __root_kek: Buffer | null = null
  let __commitment: Buffer | null = null
  let __sealed    : a7mc_sealed | null = null
  try {
    __root_kek = await a7mc_load_root_kek()
    const __kek_kid = a7mc_root_kek_kid(__root_kek)
    __commitment = a7mc_release_dek_commitment(__root_kek, frame.dek)
    __sealed   = a7mc_seal_release_dek(__root_kek, __release_id, frame.dek)
    __root_kek = null

    const __result = await a7mc_dal.a7mc_register_staged_release({
      release_id        : __release_id,
      script_id         : frame.manifest.script_id,
      build_id          : frame.manifest.build_id,
      cipher_hash       : frame.manifest.cipher_hash,
      plain_hash        : frame.manifest.plain_hash,
      core_nonce        : frame.manifest.core_nonce,
      core_tag          : frame.manifest.core_tag,
      ciphertext_size   : frame.manifest.ciphertext_size,
      kek_kid           : __kek_kid,
      import_request_id : __request_id,
      dek_commitment    : __commitment,
      sealed_dek        : __sealed.ciphertext,
      sealed_dek_iv     : __sealed.iv,
      sealed_dek_tag    : __sealed.tag,
      client_version    : frame.manifest.client_version,
      min_client_version: frame.manifest.min_client_version,
    })
    if (!__result || (__result.decision !== 'allow' && __result.decision !== 'already_staged')
        || !__result.release_id || !__result.import_request_id || !__result.kek_kid) {
      throw new Error('A7MC staged release was rejected')
    }
    return public_result(frame.manifest, __result.decision, {
      release_id : __result.release_id,
      request_id : __result.import_request_id,
      kek_kid    : __result.kek_kid,
      current_kid: __signing.current_kid,
      next_kid   : __signing.next_kid,
    })
  } finally {
    __root_kek?.fill(0)
    __commitment?.fill(0)
    __sealed?.ciphertext.fill(0)
    __sealed?.iv.fill(0)
    __sealed?.tag.fill(0)
  }

}

async function run(): Promise<void> {

  a7mc_reject_release_env(process.env)
  const __args = a7mc_parse_release_import_args(process.argv.slice(2))
  if (__args.mode === 'check') {
    const __manifest = await a7mc_read_release_manifest(__args.manifest_path)
    const __core     = await a7mc_read_release_core(__args.core_path, __manifest)
    try {
      process.stdout.write(`${JSON.stringify(public_result(__manifest, 'valid'))}\n`)
    } finally {
      __core.fill(0)
    }
    return
  }

  const __frame = a7mc_read_import_frame_fd(__args.frame_fd)
  try {
    const __result = await commit_release(__frame)
    process.stdout.write(`${JSON.stringify(__result)}\n`)
  } finally {
    __frame.core.fill(0)
    __frame.dek.fill(0)
  }

}

run().catch(__error => {
  console.error('[ - A7MC - ] release import failed:', (__error as Error).message)
  process.exitCode = 1
})
