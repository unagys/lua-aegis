// - cloudflare r2 client — s3-compatible object storage for script files - \\

import { S3Client,
         PutObjectCommand,
         GetObjectCommand,
         CopyObjectCommand,
         DeleteObjectCommand } from '@aws-sdk/client-s3'
import { randomBytes }         from 'node:crypto'
import { env }                 from '@/lib/env'

// - singleton r2 client - \\
let __r2_client: S3Client | null = null

/**
 * @description fail-fast guard. R2_* env are all optional at boot — we lazy-validate here so a
 *   deploy that never touches storage doesn't have to configure R2. callers get a clear error on
 *   the first attempted op instead of an opaque AWS SDK exception about empty credentials.
 * @returns {void}
 */
function __assert_r2_configured(): void {

  const __missing: string[] = []
  if (!env.s3_access_key_id)     __missing.push('R2_ACCESS_KEY_ID')
  if (!env.s3_secret_access_key) __missing.push('R2_SECRET_ACCESS_KEY')
  if (!env.s3_endpoint)          __missing.push('R2_ENDPOINT')
  if (!env.s3_bucket)            __missing.push('R2_BUCKET')
  if (__missing.length > 0) {
    throw new Error(`[ - R2 - ] storage requested but not configured — set ${__missing.join(', ')} in your env`)
  }

}

/**
 * @description get (or lazily init) the singleton r2/s3 client
 * @returns {S3Client}
 */
function get_r2(): S3Client {

  if (__r2_client) return __r2_client

  __assert_r2_configured()

  __r2_client = new S3Client({
    region         : env.s3_region,
    endpoint       : env.s3_endpoint || undefined,
    credentials    : {
      accessKeyId    : env.s3_access_key_id,
      secretAccessKey: env.s3_secret_access_key,
    },
    forcePathStyle : true,
  })

  return __r2_client

}

/**
 * @description upload a raw script file buffer to R2 and return the object key
 * @param {string}      project_id  - owning project uuid
 * @param {string}      script_id   - script uuid (used as filename)
 * @param {Buffer}      body        - raw file bytes
 * @param {string}      mime        - content type (e.g. text/plain)
 * @returns {Promise<string>}       - the stored object key
 */
export async function upload_script_file(
  project_id: string,
  script_id : string,
  body      : Buffer,
  mime      : string,
): Promise<string> {

  const key = `scripts/${project_id}/${script_id}.lua`

  await get_r2().send(new PutObjectCommand({
    Bucket     : env.s3_bucket,
    Key        : key,
    Body       : body,
    ContentType: mime,
  }))

  return key

}

/**
 * @description upload a pre-wrapped (wrap_script_static output) lua source to R2. this blob is
 *   fetched per-request by the delivery path /api/v9/pl, AK1-encrypted with cdn_key, and shipped
 *   to the loader. stored under a separate prefix from raw to make audits + cleanup easier.
 * @param {string} project_id
 * @param {string} script_id
 * @param {Buffer} body  - wrapped lua source as utf-8 bytes
 * @returns {Promise<string>} stored object key
 */
export async function upload_wrapped_file(
  project_id: string,
  script_id : string,
  body      : Buffer,
): Promise<string> {

  const key = `scripts/wrapped/${project_id}/${script_id}.lua`

  await get_r2().send(new PutObjectCommand({
    Bucket     : env.s3_bucket,
    Key        : key,
    Body       : body,
    ContentType: 'text/plain; charset=utf-8',
  }))

  return key

}

/**
 * @description upload a luraph-obfuscated lua source to R2. preferred by the delivery path over
 *   the un-obfuscated wrapped blob — see v9.preload.controller.ts fallback chain.
 * @param {string} project_id
 * @param {string} script_id
 * @param {Buffer} body  - obfuscated lua source as utf-8 bytes
 * @returns {Promise<string>} stored object key
 */
export async function upload_obfuscated_file(
  project_id: string,
  script_id : string,
  body      : Buffer,
): Promise<string> {

  const key = `scripts/obfuscated/${project_id}/${script_id}.lua`

  await get_r2().send(new PutObjectCommand({
    Bucket     : env.s3_bucket,
    Key        : key,
    Body       : body,
    ContentType: 'text/plain; charset=utf-8',
  }))

  return key

}

/**
 * @description upload a Luraph-obfuscated blob to a fresh immutable object key. callers can update
 *   the database metadata only after this upload succeeds, so a failed metadata write never replaces
 *   the artifact used by active sessions.
 * @param {string} project_id
 * @param {string} script_id
 * @param {Buffer} body
 * @returns {Promise<string>} unique stored object key
 */
export async function upload_obfuscated_file_versioned(
  project_id: string,
  script_id : string,
  body      : Buffer,
): Promise<string> {

  const __version = randomBytes(12).toString('hex')
  const __key     = `scripts/obfuscated/${project_id}/${script_id}.${__version}.lua`

  await get_r2().send(new PutObjectCommand({
    Bucket     : env.s3_bucket,
    Key        : __key,
    Body       : body,
    ContentType: 'text/plain; charset=utf-8',
  }))

  return __key

}


// !!! account avatars !!! \\
// - custom avatars live in the SAME private bucket as scripts under a flat per-account key. they are   - \\
// - NEVER public-read — the browser fetches them through GET /avatars/[id], which streams the object    - \\
// - back, so the bucket stays private (scripts must not leak). the key carries no extension; the stored - \\
// - ContentType is the source of truth, echoed by the serve route. deterministic key → a re-upload      - \\
// - overwrites in place, so a user never accumulates orphan avatar objects.                              - \\

/**
 * @description deterministic R2 object key for an account's avatar. account_id is a server-validated
 *   UUID so the key can never carry user-controlled path traversal.
 * @param {string} account_id - account UUID
 * @returns {string} the object key
 */
function __avatar_key(account_id: string): string {

  return `avatars/${account_id}`

}

/**
 * @description which bucket avatars live in. the PUBLIC bucket (env.r2_public_bucket) when configured —
 *   so the cdn custom domain serves them directly with no app involvement — else the private scripts
 *   bucket as a dev fallback (paired with the app /avatars/[id] proxy). scripts NEVER move here.
 * @returns {string} bucket name
 */
function __avatar_bucket(): string {

  return env.r2_public_bucket || env.s3_bucket

}

/**
 * @description upload (or overwrite) an account's custom avatar. body is the already-cropped square the
 *   client produced; the controller has validated mime + byte size before calling. content is treated
 *   as immutable for a year — the stored `/avatars/{id}?v={ts}` url busts cache on every re-upload.
 * @param {string} account_id - account UUID (deterministic key segment)
 * @param {Buffer} body       - image bytes
 * @param {string} mime       - content type (image/webp | image/png | image/jpeg)
 * @returns {Promise<string>} the stored object key
 */
export async function upload_avatar(account_id: string, body: Buffer, mime: string): Promise<string> {

  const key = __avatar_key(account_id)

  await get_r2().send(new PutObjectCommand({
    Bucket      : __avatar_bucket(),
    Key         : key,
    Body        : body,
    ContentType : mime,
    CacheControl: 'public, max-age=31536000, immutable',
  }))

  return key

}

/**
 * @description upload a static public asset (the default avatar templates) to the PUBLIC avatar bucket
 *   at an explicit key. one-time use from scripts/upload-avatar-templates.ts so the cdn custom domain
 *   serves the templates too. immutable cache → the cdn edge-caches it, so reads stay free.
 * @param {string} key  - object key (e.g. assets/avatar/template/1.png)
 * @param {Buffer} body - file bytes
 * @param {string} mime - content type
 * @returns {Promise<string>} the stored key
 */
export async function upload_public_asset(key: string, body: Buffer, mime: string): Promise<string> {

  await get_r2().send(new PutObjectCommand({
    Bucket      : __avatar_bucket(),
    Key         : key,
    Body        : body,
    ContentType : mime,
    CacheControl: 'public, max-age=31536000, immutable',
  }))

  return key

}

/**
 * @description fetch an account's avatar bytes + content type for the public serve route. returns null
 *   when the object is missing (deleted / never uploaded) so the route can fall through to a redirect.
 * @param {string} account_id - account UUID
 * @returns {Promise<{ body: Buffer; mime: string } | null>}
 */
export async function get_avatar(account_id: string): Promise<{ body: Buffer; mime: string } | null> {

  try {
    const res = await get_r2().send(new GetObjectCommand({
      Bucket: __avatar_bucket(),
      Key   : __avatar_key(account_id),
    }))
    if (!res.Body) return null

    const chunks: Uint8Array[] = []
    for await (const chunk of res.Body as AsyncIterable<Uint8Array>) chunks.push(chunk)
    return { body: Buffer.concat(chunks), mime: res.ContentType ?? 'image/webp' }
  } catch {
    return null
  }

}

/**
 * @description delete an account's avatar object (best-effort) when the user reverts to the default.
 * @param {string} account_id - account UUID
 * @returns {Promise<void>}
 */
export async function delete_avatar(account_id: string): Promise<void> {

  await get_r2().send(new DeleteObjectCommand({
    Bucket: __avatar_bucket(),
    Key   : __avatar_key(account_id),
  }))

}

// !!! workspace membership avatars !!! \\
// - owner-set per-member override avatars live under a DISTINCT key namespace so they can never collide  - \\
// - with or overwrite an account avatar (both ids are UUIDs). same private bucket + streaming serve.      - \\

/**
 * @description deterministic R2 object key for a membership override avatar. membership_id is a
 *   server-validated UUID so the key can never carry user-controlled path traversal.
 * @param {string} membership_id - workspace membership UUID
 * @returns {string} the object key
 */
function __membership_avatar_key(membership_id: string): string {

  return `avatars/membership/${membership_id}`

}

/**
 * @description upload (or overwrite) a membership override avatar. mime + size validated by the caller.
 * @param {string} membership_id - workspace membership UUID
 * @param {Buffer} body          - image bytes
 * @param {string} mime          - content type (image/webp | image/png | image/jpeg)
 * @returns {Promise<string>} the stored object key
 */
export async function upload_membership_avatar(membership_id: string, body: Buffer, mime: string): Promise<string> {

  const key = __membership_avatar_key(membership_id)

  await get_r2().send(new PutObjectCommand({
    Bucket      : __avatar_bucket(),
    Key         : key,
    Body        : body,
    ContentType : mime,
    CacheControl: 'public, max-age=31536000, immutable',
  }))

  return key

}

/**
 * @description fetch a membership override avatar's bytes + content type for the serve route.
 * @param {string} membership_id - workspace membership UUID
 * @returns {Promise<{ body: Buffer; mime: string } | null>}
 */
export async function get_membership_avatar(membership_id: string): Promise<{ body: Buffer; mime: string } | null> {

  try {
    const res = await get_r2().send(new GetObjectCommand({
      Bucket: __avatar_bucket(),
      Key   : __membership_avatar_key(membership_id),
    }))
    if (!res.Body) return null

    const chunks: Uint8Array[] = []
    for await (const chunk of res.Body as AsyncIterable<Uint8Array>) chunks.push(chunk)
    return { body: Buffer.concat(chunks), mime: res.ContentType ?? 'image/webp' }
  } catch {
    return null
  }

}

/**
 * @description delete a membership override avatar object (best-effort) when the owner reverts it.
 * @param {string} membership_id - workspace membership UUID
 * @returns {Promise<void>}
 */
export async function delete_membership_avatar(membership_id: string): Promise<void> {

  await get_r2().send(new DeleteObjectCommand({
    Bucket: __avatar_bucket(),
    Key   : __membership_avatar_key(membership_id),
  }))

}

// !!! storefront hub logos !!! \\
// - the owner-set hub logo shown on the public /store page. lives under a DISTINCT key namespace so it     - \\
// - can never collide with an account/membership avatar. same public-or-private bucket + streaming serve   - \\
// - via GET /store-logos/[account_id]. account_id is a server-validated UUID, so no path traversal.        - \\

/**
 * @description deterministic R2 object key for an account's storefront hub logo.
 * @param {string} account_id - account UUID
 * @returns {string} the object key
 */
function __store_logo_key(account_id: string): string {

  return `store-logos/${account_id}`

}

/**
 * @description upload (or overwrite) an account's storefront hub logo. mime + size validated by the caller.
 * @param {string} account_id - account UUID (deterministic key segment)
 * @param {Buffer} body       - image bytes
 * @param {string} mime       - content type (image/webp | image/png | image/jpeg)
 * @returns {Promise<string>} the stored object key
 */
export async function upload_store_logo(account_id: string, body: Buffer, mime: string): Promise<string> {

  const key = __store_logo_key(account_id)

  await get_r2().send(new PutObjectCommand({
    Bucket      : __avatar_bucket(),
    Key         : key,
    Body        : body,
    ContentType : mime,
    CacheControl: 'public, max-age=31536000, immutable',
  }))

  return key

}

/**
 * @description fetch an account's hub logo bytes + content type for the public serve route. null when the
 *   object is missing (never uploaded / deleted) so the route can 404 and the page falls back.
 * @param {string} account_id - account UUID
 * @returns {Promise<{ body: Buffer; mime: string } | null>}
 */
export async function get_store_logo(account_id: string): Promise<{ body: Buffer; mime: string } | null> {

  try {
    const res = await get_r2().send(new GetObjectCommand({
      Bucket: __avatar_bucket(),
      Key   : __store_logo_key(account_id),
    }))
    if (!res.Body) return null

    const chunks: Uint8Array[] = []
    for await (const chunk of res.Body as AsyncIterable<Uint8Array>) chunks.push(chunk)
    return { body: Buffer.concat(chunks), mime: res.ContentType ?? 'image/webp' }
  } catch {
    return null
  }

}

/**
 * @description delete an account's hub logo object (best-effort) when the owner reverts it.
 * @param {string} account_id - account UUID
 * @returns {Promise<void>}
 */
export async function delete_store_logo(account_id: string): Promise<void> {

  await get_r2().send(new DeleteObjectCommand({
    Bucket: __avatar_bucket(),
    Key   : __store_logo_key(account_id),
  }))

}

// !!! storefront hub banners !!! \\
// - the owner-set painting behind the lockup on the public /store page. own key namespace, same bucket   - \\
// - and serve pattern as the hub logo — only the size ceiling differs (a banner is a wide backdrop, so   - \\
// - the controller allows more bytes than a square logo).                                                - \\

/**
 * @description deterministic R2 object key for an account's storefront banner.
 * @param {string} account_id - account UUID
 * @returns {string} the object key
 */
function __store_banner_key(account_id: string): string {

  return `store-banners/${account_id}`

}

/**
 * @description upload (or overwrite) an account's storefront banner. mime + size validated by the caller.
 * @param {string} account_id - account UUID (deterministic key segment)
 * @param {Buffer} body       - image bytes
 * @param {string} mime       - content type (image/webp | image/png | image/jpeg)
 * @returns {Promise<string>} the stored object key
 */
export async function upload_store_banner(account_id: string, body: Buffer, mime: string): Promise<string> {

  const key = __store_banner_key(account_id)

  await get_r2().send(new PutObjectCommand({
    Bucket      : __avatar_bucket(),
    Key         : key,
    Body        : body,
    ContentType : mime,
    CacheControl: 'public, max-age=31536000, immutable',
  }))

  return key

}

/**
 * @description fetch an account's banner bytes + content type for the public serve route. null when the
 *   object is missing so the route can 404 and the store falls back to the default painting.
 * @param {string} account_id - account UUID
 * @returns {Promise<{ body: Buffer; mime: string } | null>}
 */
export async function get_store_banner(account_id: string): Promise<{ body: Buffer; mime: string } | null> {

  try {
    const res = await get_r2().send(new GetObjectCommand({
      Bucket: __avatar_bucket(),
      Key   : __store_banner_key(account_id),
    }))
    if (!res.Body) return null

    const chunks: Uint8Array[] = []
    for await (const chunk of res.Body as AsyncIterable<Uint8Array>) chunks.push(chunk)
    return { body: Buffer.concat(chunks), mime: res.ContentType ?? 'image/webp' }
  } catch {
    return null
  }

}

/**
 * @description delete an account's banner object (best-effort) when the owner reverts to the default art.
 * @param {string} account_id - account UUID
 * @returns {Promise<void>}
 */
export async function delete_store_banner(account_id: string): Promise<void> {

  await get_r2().send(new DeleteObjectCommand({
    Bucket: __avatar_bucket(),
    Key   : __store_banner_key(account_id),
  }))

}

/**
 * @description build the deterministic R2 key for a stored version-snapshot blob. all segments are
 *   server-validated UUIDs so the key can never carry user-controlled path traversal.
 * @param {string} project_id
 * @param {string} script_id
 * @param {string} version_id - the script_versions row uuid
 * @returns {string} the object key
 */
export function script_version_key(project_id: string, script_id: string, version_id: string): string {

  return `scripts/versions/${project_id}/${script_id}/${version_id}.lua`

}

/**
 * @description server-side copy of one R2 object to another key (no download round-trip). used by the
 *   versioning flow to snapshot the live obfuscated blob into a per-version key, and to restore a
 *   version's blob back over the live obfuscated key.
 * @param {string} src_key - source object key
 * @param {string} dst_key - destination object key
 * @returns {Promise<void>}
 */
export async function r2_copy(src_key: string, dst_key: string): Promise<void> {

  await get_r2().send(new CopyObjectCommand({
    Bucket    : env.s3_bucket,
    CopySource: `${env.s3_bucket}/${src_key}`,
    Key       : dst_key,
  }))

}

/**
 * @description delete a script file from R2 by its stored key
 * @param {string} key - the object key previously returned by upload_script_file
 * @returns {Promise<void>}
 */
export async function delete_script_file(key: string): Promise<void> {

  await get_r2().send(new DeleteObjectCommand({
    Bucket: env.s3_bucket,
    Key   : key,
  }))

}

/**
 * @description download a script file from R2 and return its text content
 * @param {string} key - the object key (e.g. "scripts/{project}/{script}.lua")
 * @returns {Promise<string>} raw file content as UTF-8 string
 */
export async function get_script_file(key: string): Promise<string> {

  const res = await get_r2().send(new GetObjectCommand({
    Bucket: env.s3_bucket,
    Key   : key,
  }))

  if (!res.Body) throw new Error('R2: empty body for key: ' + key)

  const chunks: Uint8Array[] = []
  for await (const chunk of res.Body as AsyncIterable<Uint8Array>) {
    chunks.push(chunk)
  }

  return Buffer.concat(chunks).toString('utf-8')

}

// - in-memory obfuscated-blob cache. the /pl preload + script_serve hot path fetched the SAME       - \\
// - per-script obfuscated blob from R2 on EVERY execute; that R2 round-trip dominated load latency.  - \\
// - the blob is identical across all users (per-session AK1 is applied AFTER fetch), so a            - \\
// - process-wide cache is safe. bounded LRU + TTL; explicitly busted on re-obfuscation              - \\
// - (obfuscate_and_store calls invalidate_script_file). lives in the long-running pm2 process.        - \\
const __blob_cache                          = new Map<string, { content: string; expires: number }>()
// - cap entries; 512 covers operators with many active scripts so cache thrashing doesn't force a   - \\
// - constant R2 round-trip storm (closes H-5). Luraph blobs are large-ish so each entry costs some  - \\
// - memory, but 512 × ~50KB worst-case ≈ 25MB heap is acceptable for the hit-rate win.               - \\
const __blob_cache_max                      = 512
const __blob_cache_ttl_ms                   = 5 * 60 * 1000      // - 5 min safety net beyond explicit invalidation - \\

/**
 * @description drop a cached blob so the next read re-fetches from R2. call after re-uploading the
 *   object at `key` (deterministic obfuscated key → same path, new content).
 * @param {string} key - the R2 object key
 * @returns {void}
 */
export function invalidate_script_file(key: string): void {

  __blob_cache.delete(key)

}

/**
 * @description like get_script_file but served from a bounded in-memory LRU+TTL cache. used by the
 *   delivery hot path (/pl, script_serve) so repeated executes don't pay an R2 round-trip each time.
 * @param {string} key - the R2 object key
 * @returns {Promise<string>} raw file content as UTF-8 string
 */
export async function get_script_file_cached(key: string): Promise<string> {

  const now = Date.now()
  const hit = __blob_cache.get(key)
  if (hit && hit.expires > now) {
    // - LRU touch: re-insert so this key becomes most-recently-used - \\
    __blob_cache.delete(key)
    __blob_cache.set(key, hit)
    return hit.content
  }

  const content = await get_script_file(key)
  __blob_cache.set(key, { content, expires: now + __blob_cache_ttl_ms })

  // - evict oldest entries while over the cap (Map preserves insertion order) - \\
  while (__blob_cache.size > __blob_cache_max) {
    const oldest = __blob_cache.keys().next().value
    if (oldest === undefined) break
    __blob_cache.delete(oldest)
  }

  return content

}
