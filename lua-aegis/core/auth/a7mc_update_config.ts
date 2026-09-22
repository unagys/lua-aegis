import * as fs       from 'node:fs'
import * as path     from 'node:path'
import * as crypto   from 'node:crypto'
import * as config   from '@core/auth/a7mc_config'
import * as oidc     from '@core/auth/a7mc_release_oidc'
import * as storage  from '@core/storage/a7mc_update'
import type { a7mc_update_certificate, a7mc_update_purpose } from '@core/crypto/a7mc_update_manifest'

function secret_file(name: string, maximum: number): string {

  const __path = process.env[name]
  if (!__path || !path.isAbsolute(__path)) throw new Error('Missing update secret file')
  const __fd = fs.openSync(__path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    const __stat = fs.fstatSync(__fd)
    if (!__stat.isFile() || __stat.size < 1 || __stat.size > maximum || (__stat.mode & 0o007) !== 0) {
      throw new Error('Invalid update secret permissions')
    }
    return fs.readFileSync(__fd, 'utf8').trim()
  } finally {
    fs.closeSync(__fd)
  }

}

function b64(value: string | undefined, size?: number): Buffer {

  if (!value) throw new Error('Missing update key configuration')
  const __bytes = Buffer.from(value, 'base64url')
  if (__bytes.toString('base64url') !== value || (size !== undefined && __bytes.length !== size)) {
    throw new Error('Invalid update key configuration')
  }
  return __bytes

}

/**
 * @description Load the explicitly enabled release broker without ever loading an offline root private key.
 * @returns Server-only OIDC, storage, leaf signing, delegation and script policy.
 */
export function a7mc_get_update_config() {

  if (process.env.A7MC_RELEASE_BROKER_ENABLED !== '1') throw new Error('Release broker is disabled')
  const __auth = config.a7mc_get_config()
  const __root = b64(process.env.A7MC_UPDATE_ROOT_CURRENT_SPKI_B64, 44)
  const __roots = process.env.A7MC_UPDATE_ROOT_NEXT_SPKI_B64
    ? [__root, b64(process.env.A7MC_UPDATE_ROOT_NEXT_SPKI_B64, 44)] : [__root]
  const __private_bytes = b64(secret_file('A7MC_UPDATE_LEAF_FILE', 512))
  let __private_key: crypto.KeyObject
  try {
    __private_key = crypto.createPrivateKey({ key: __private_bytes, type: 'pkcs8', format: 'der' })
    if (__private_key.asymmetricKeyType !== 'ed25519') throw new Error('Invalid update signing key')
  } finally {
    __private_bytes.fill(0)
  }
  const __certificates = new Map<a7mc_update_purpose, a7mc_update_certificate>()
  for (const __purpose of ['app', 'bootstrapper'] as const) {
    const __name = __purpose === 'app' ? 'A7MC_UPDATE_APP_DELEGATION_FILE' : 'A7MC_UPDATE_BOOTSTRAPPER_DELEGATION_FILE'
    const __value = JSON.parse(secret_file(__name, 16384)) as Record<string, string>
    if (Object.keys(__value).sort().join(',') !== 'raw_b64url,root_kid,signature_b64url') throw new Error('Invalid update delegation file')
    __certificates.set(__purpose, { raw: b64(__value.raw_b64url), root_kid: __value.root_kid, signature: b64(__value.signature_b64url, 64) })
  }
  return {
    scripts: __auth.scripts,
    verify: oidc.a7mc_create_release_oidc_verifier({
      audience: process.env.LUAEGIS_RELEASE_OIDC_AUDIENCE ?? '',
      allowed_workflow_shas: (process.env.A7MC_RELEASE_WORKFLOW_SHAS ?? '').split(',').filter(Boolean),
      github_read_token: secret_file('A7MC_RELEASE_GITHUB_TOKEN_FILE', 4096),
    }),
    storage: storage.a7mc_create_update_storage({
      endpoint: process.env.A7MC_UPDATE_R2_ENDPOINT ?? '', bucket: process.env.A7MC_UPDATE_R2_BUCKET ?? '',
      access_key_id: secret_file('A7MC_UPDATE_R2_ACCESS_KEY_FILE', 512),
      secret_access_key: secret_file('A7MC_UPDATE_R2_SECRET_KEY_FILE', 512),
    }),
    signing: { private_key: __private_key, roots: __roots, certificates: __certificates },
  }

}

/**
 * @description Load private artifact storage for enabled desktop delivery without publisher credentials.
 * @returns Private R2 storage operations for the delivery controller.
 */
export function a7mc_get_delivery_storage() {

  if(process.env.A7MC_UPDATE_DELIVERY_ENABLED!=='1')throw new Error('Update delivery is disabled')
  return storage.a7mc_create_update_storage({
    endpoint:process.env.A7MC_UPDATE_R2_ENDPOINT??'',bucket:process.env.A7MC_UPDATE_R2_BUCKET??'',
    access_key_id:secret_file('A7MC_UPDATE_R2_ACCESS_KEY_FILE',512),secret_access_key:secret_file('A7MC_UPDATE_R2_SECRET_KEY_FILE',512),
  })

}
