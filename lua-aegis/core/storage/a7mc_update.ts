import * as s3       from '@aws-sdk/client-s3'
import { Readable } from 'node:stream'
import * as presign  from '@aws-sdk/s3-request-presigner'
import * as crypto   from 'node:crypto'
import * as fs       from 'node:fs/promises'
import * as os       from 'node:os'
import * as path     from 'node:path'
import * as manifest from '@core/crypto/a7mc_update_manifest'

const __uuid_v4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const __media_type = 'application/octet-stream'

export interface a7mc_update_storage_config {
  endpoint         : string
  bucket           : string
  access_key_id    : string
  secret_access_key: string
}

export interface a7mc_update_storage_artifact {
  release_id: string
  grant_id  : string
  artifact  : manifest.a7mc_update_artifact
}

export interface a7mc_update_storage_services {
  client?: s3.S3Client
  now   ?: () => Date
}

function fail(): never {

  throw new Error('A7MC update storage verification failed')

}

function snapshot(input: a7mc_update_storage_artifact): a7mc_update_storage_artifact {

  if (input.grant_id.length !== 36 || !__uuid_v4.test(input.grant_id)) fail()
  const __input = { release_id: input.release_id, grant_id: input.grant_id, artifact: { ...input.artifact, sha256: Buffer.from(input.artifact.sha256) } }
  manifest.a7mc_validate_update_artifact(__input.release_id, __input.artifact)
  return __input

}

function staging_key(input: a7mc_update_storage_artifact): string {

  return `a7mc/staging/${input.release_id}/${input.grant_id}/${input.artifact.artifact_id}`

}

function final_key(input: a7mc_update_storage_artifact): string {

  return `a7mc/final/${input.release_id}/${input.artifact.artifact_id}/${input.artifact.sha256.toString('hex')}`

}

async function read_verified(
  client: s3.S3Client,
  bucket: string,
  key   : string,
  input : a7mc_update_storage_artifact,
  output?: fs.FileHandle,
): Promise<void> {

  const __response = await client.send(new s3.GetObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: AbortSignal.timeout(120000) })
  const __body = __response.Body
  if (!__body || typeof (__body as AsyncIterable<Uint8Array>)[Symbol.asyncIterator] !== 'function') fail()
  const __stream = __body as AsyncIterable<Uint8Array> & { destroy?: () => void }
  let __received = 0n
  const __hash = crypto.createHash('sha256')
  try {
    if (__response.ContentLength !== Number(input.artifact.size) || __response.ContentType !== __media_type) fail()
    for await (const __chunk of __stream) {
      if (!(__chunk instanceof Uint8Array)) fail()
      __received += BigInt(__chunk.byteLength)
      if (__received > input.artifact.size) fail()
      __hash.update(__chunk)
      if (output) await output.writeFile(__chunk)
    }
    if (__received !== input.artifact.size || !crypto.timingSafeEqual(__hash.digest(), input.artifact.sha256)) fail()
  } finally {
    __stream.destroy?.()
  }

}

function precondition_failed(error: unknown): boolean {

  if (!error || typeof error !== 'object') return false
  const __error = error as { $metadata?: { httpStatusCode?: number } }
  return __error.$metadata?.httpStatusCode === 412

}

/**
 * @description Construct private R2 artifact grants and verified immutable publication helpers.
 * @param config Server-only dedicated R2 endpoint, bucket, and credentials.
 * @param services Trusted construction dependencies for offline tests and server time.
 * @returns Storage methods; persist their verified receipts in the broker transaction.
 */
export function a7mc_create_update_storage(config: a7mc_update_storage_config, services: a7mc_update_storage_services = {}) {

  const __endpoint = new URL(config.endpoint)
  if (__endpoint.protocol !== 'https:' || __endpoint.port !== '' || __endpoint.username !== ''
      || __endpoint.password !== '' || __endpoint.pathname !== '/' || __endpoint.search !== '' || __endpoint.hash !== ''
      || !/^[a-f0-9]{32}(?:\.eu|\.fedramp)?\.r2\.cloudflarestorage\.com$/.test(__endpoint.hostname)
      || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(config.bucket)
      || !config.access_key_id || !config.secret_access_key) fail()
  const __bucket = config.bucket
  const __client = services.client ?? new s3.S3Client({
    region: 'auto', endpoint: __endpoint.origin, forcePathStyle: true,
    credentials: { accessKeyId: config.access_key_id, secretAccessKey: config.secret_access_key },
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
    maxAttempts: 2,
  })
  const __now = services.now ?? (() => new Date())
  return {
    async grant(input: a7mc_update_storage_artifact) {

      const __input = snapshot(input)
      const __date = __now()
      const __now_s = Math.floor(__date.getTime() / 1000)
      if (!Number.isSafeInteger(__now_s) || __now_s <= 0) fail()
      const __key = staging_key(__input)
      const __hex = __input.artifact.sha256.toString('hex')
      const __command = new s3.PutObjectCommand({
        Bucket: __bucket, Key: __key, ContentLength: Number(__input.artifact.size),
        ContentType: __media_type, Metadata: { sha256: __hex },
      })
      const __url = await presign.getSignedUrl(__client, __command, {
        expiresIn: 300, signingDate: __date,
        signableHeaders: new Set(['content-length', 'content-type', 'x-amz-meta-sha256']),
        unhoistableHeaders: new Set(['x-amz-meta-sha256']),
      })
      const __parsed = new URL(__url)
      if (__parsed.origin !== __endpoint.origin || __parsed.pathname !== `/${__bucket}/${__key}`) fail()
      const __signed_headers = __parsed.searchParams.get('X-Amz-SignedHeaders')?.split(';') ?? []
      if (!['content-length', 'content-type', 'x-amz-meta-sha256'].every((header) => __signed_headers.includes(header))) fail()
      return { staging_key: __key, upload_url: __url, expires_at_s: __now_s + 300,
        required_headers: { 'content-type': __media_type, 'x-amz-meta-sha256': __hex } }

    },
    async download(input: { release_id:string; artifact:manifest.a7mc_update_artifact; object_key:string }, offset:bigint) {

      manifest.a7mc_validate_update_artifact(input.release_id,input.artifact)
      const __expected_key=`a7mc/final/${input.release_id}/${input.artifact.artifact_id}/${input.artifact.sha256.toString('hex')}`
      if(input.object_key!==__expected_key||offset<0n||offset>=input.artifact.size)fail()
      const __remaining=input.artifact.size-offset
      const __range=`bytes ${offset}-${input.artifact.size-1n}/${input.artifact.size}`
      const __response=await __client.send(new s3.GetObjectCommand({Bucket:__bucket,Key:__expected_key,
        ...(offset>0n?{Range:`bytes=${offset}-`}:{})}),{abortSignal:AbortSignal.timeout(300000)})
      const __stream=__response.Body as (AsyncIterable<Uint8Array>&{destroy?:()=>void})|undefined
      if(!__stream||typeof __stream[Symbol.asyncIterator]!=='function')fail()
      if(__response.ContentLength!==Number(__remaining)||__response.ContentType!==__media_type
        ||(offset>0n?__response.ContentRange!==__range:__response.ContentRange!==undefined)) {
        __stream.destroy?.()
        fail()
      }
      async function* bounded() {

        let __size=0n
        try {
          for await(const __chunk of __stream!) {
            if(!(__chunk instanceof Uint8Array))fail()
            __size+=BigInt(__chunk.byteLength)
            if(__size>__remaining)fail()
            yield __chunk
          }
          if(__size!==__remaining)fail()
        } finally { __stream!.destroy?.() }

      }
      return {body:Readable.toWeb(Readable.from(bounded())) as ReadableStream<Uint8Array>,length:__remaining,
        content_range:offset>0n?__range:null,status:offset>0n?206:200}

    },
    async finalize(input: a7mc_update_storage_artifact) {

      const __input = snapshot(input)
      const __key = final_key(__input)
      const __directory = await fs.mkdtemp(path.join(os.tmpdir(), 'a7mc-update-'))
      const __filename = path.join(__directory, 'verified-artifact')
      let __file: fs.FileHandle | undefined
      try {
        __file = await fs.open(__filename, 'wx+', 0o600)
        await read_verified(__client, __bucket, staging_key(__input), __input, __file)
        await __file.sync()
        const __body = __file.createReadStream({ start: 0, autoClose: false })
        try {
          await __client.send(new s3.PutObjectCommand({
            Bucket: __bucket, Key: __key, Body: __body, ContentLength: Number(__input.artifact.size),
            ContentType: __media_type, CacheControl: 'no-store', Metadata: { sha256: __input.artifact.sha256.toString('hex') },
            IfNoneMatch: '*',
          }), { abortSignal: AbortSignal.timeout(120000) })
        } catch (error) {
          if (!precondition_failed(error)) throw error
          await read_verified(__client, __bucket, __key, __input)
        } finally {
          __body.destroy()
        }
        return { object_key: __key, size: __input.artifact.size, sha256: Buffer.from(__input.artifact.sha256) }
      } finally {
        await __file?.close()
        await fs.rm(__directory, { recursive: true, force: true })
      }

    },
  }

}
