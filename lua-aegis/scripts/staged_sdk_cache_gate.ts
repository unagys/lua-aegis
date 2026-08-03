import { createHash }    from 'node:crypto'
import { resolve }       from 'node:path'
import { fileURLToPath } from 'node:url'

export type staged_sdk_cache_gate_mode = 'candidate' | 'base'

export type staged_sdk_fetch = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>

export type staged_sdk_cache_gate_options = {
  mode                 : staged_sdk_cache_gate_mode
  public_url           : string
  cloudflare_token     : string
  cloudflare_zone      : string
  expected_identity    : string
  expected_source_sha? : string
  attempts?            : number
  retry_delay_ms?      : number
  fetch_impl?          : staged_sdk_fetch
}

export type staged_sdk_cache_gate_result = {
  purge_succeeded: boolean
}

function __required(value: string | undefined, name: string): string {

  if (!value) throw new Error(`Missing ${name}`)
  return value

}

function __exact_public_url(value: string): URL {

  const __url = new URL(value)
  if (__url.protocol !== 'https:'
    || __url.pathname !== '/sdk/library.lua'
    || __url.search !== ''
    || __url.hash !== '') {
    throw new Error('Public SDK URL must be the exact HTTPS customer route')
  }
  return __url

}

function __is_uncached(status: string | null): boolean {

  const __status = (status ?? '').toLowerCase()
  return __status === 'dynamic' || __status === 'bypass'

}

function __etag_matches(etag: string | null, body_sha: string): boolean {

  if (etag === null) return true
  return etag === `"${body_sha}"` || etag === `W/"${body_sha}"`

}

async function __purge_exact_url(
  options   : staged_sdk_cache_gate_options,
  public_url: URL,
  fetch_impl: staged_sdk_fetch,
): Promise<boolean> {

  try {
    const __response = await fetch_impl(
      `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(options.cloudflare_zone)}/purge_cache`,
      {
        method : 'POST',
        headers: {
          authorization : `Bearer ${options.cloudflare_token}`,
          'content-type': 'application/json',
        },
        body  : JSON.stringify({ files: [public_url.toString()] }),
        signal: AbortSignal.timeout(20_000),
      },
    )
    const __result = await __response.json().catch(() => null) as { success?: unknown } | null
    return __response.ok && __result?.success === true
  } catch {
    return false
  }

}

async function __verify_once(
  options        : staged_sdk_cache_gate_options,
  public_url     : URL,
  purge_succeeded: boolean,
  fetch_impl     : staged_sdk_fetch,
): Promise<boolean> {

  try {
    const __response = await fetch_impl(public_url, {
      headers: { accept: 'text/plain' },
      signal : AbortSignal.timeout(20_000),
    })
    if (!__response.ok) return false
    const __body = await __response.text()
    if (Buffer.byteLength(__body, 'utf8') < 1_000) return false
    if (!purge_succeeded && !__is_uncached(__response.headers.get('cf-cache-status'))) return false

    if (options.mode === 'base') {
      return __response.headers.get('x-lua-aegis-build-identity') !== options.expected_identity
    }

    const __body_sha = createHash('sha256').update(__body).digest('hex')
    return __etag_matches(__response.headers.get('etag'), __body_sha)
      && __response.headers.get('x-lua-aegis-sdk-body-sha256') === __body_sha
      && __response.headers.get('x-lua-aegis-sdk-source-sha256') === options.expected_source_sha
      && __response.headers.get('x-lua-aegis-build-identity') === options.expected_identity
  } catch {
    return false
  }

}

function __delay(duration_ms: number): Promise<void> {

  return new Promise(resolve => setTimeout(resolve, duration_ms))

}

/**
 * @description purge the exact public SDK route when allowed, then require two consecutive customer-path responses.
 * @param {staged_sdk_cache_gate_options} options - immutable cache and artifact expectations
 * @returns {Promise<staged_sdk_cache_gate_result>} purge evidence after successful verification
 */
export async function verify_public_staged_sdk(
  options: staged_sdk_cache_gate_options,
): Promise<staged_sdk_cache_gate_result> {

  const __public_url = __exact_public_url(options.public_url)
  __required(options.cloudflare_token, 'Cloudflare token')
  __required(options.cloudflare_zone, 'Cloudflare zone')
  __required(options.expected_identity, 'expected SDK identity')
  if (options.mode === 'candidate' && !/^[0-9a-f]{64}$/.test(options.expected_source_sha ?? '')) {
    throw new Error('Candidate SDK source identity is invalid')
  }

  const __attempts       = options.attempts ?? 10
  const __retry_delay_ms = options.retry_delay_ms ?? 2_000
  const __fetch_impl     = options.fetch_impl ?? fetch
  if (!Number.isSafeInteger(__attempts) || __attempts < 1 || __attempts > 20) {
    throw new Error('SDK verification attempt count is invalid')
  }
  if (!Number.isSafeInteger(__retry_delay_ms) || __retry_delay_ms < 0 || __retry_delay_ms > 10_000) {
    throw new Error('SDK verification retry delay is invalid')
  }

  const __purge_succeeded = await __purge_exact_url(options, __public_url, __fetch_impl)
  for (let __attempt = 0; __attempt < __attempts; __attempt += 1) {
    const __first = await __verify_once(options, __public_url, __purge_succeeded, __fetch_impl)
    const __second = __first
      ? await __verify_once(options, __public_url, __purge_succeeded, __fetch_impl)
      : false
    if (__first && __second) return { purge_succeeded: __purge_succeeded }
    if (__attempt + 1 < __attempts) await __delay(__retry_delay_ms)
  }
  throw new Error('Public SDK cache and identity gate failed')

}

async function __run(): Promise<void> {

  const __mode = __required(process.argv[2], 'cache gate mode')
  if (__mode !== 'candidate' && __mode !== 'base') throw new Error('Unsupported cache gate mode')
  const __base       = new URL(__required(process.env.NEXT_PUBLIC_SDK_URL, 'public SDK base URL'))
  const __public_url = new URL('/sdk/library.lua', __base)
  if (__public_url.origin !== __base.origin) throw new Error('Public SDK origin is invalid')

  const __result = await verify_public_staged_sdk({
    mode                : __mode,
    public_url          : __public_url.toString(),
    cloudflare_token    : __required(process.env.CLOUDFLARE_API_TOKEN, 'Cloudflare token'),
    cloudflare_zone     : __required(process.env.CLOUDFLARE_ZONE_ID, 'Cloudflare zone'),
    expected_identity   : __mode === 'candidate'
      ? __required(process.env.CANARY_MARKER, 'canary identity')
      : __required(process.env.PREVIOUS_CANARY_IDENTITY, 'previous canary identity'),
    expected_source_sha : __mode === 'candidate'
      ? __required(process.env.CANARY_SDK_SHA, 'candidate SDK source identity')
      : undefined,
  })
  if (!__result.purge_succeeded) {
    console.log('[ - STAGED_CANARY - ] purge unavailable; verified two uncached public SDK responses')
  }

}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  __run().catch((error: unknown) => {
    console.log(`[ - STAGED_CANARY - ] ${(error as Error).message}`)
    process.exit(1)
  })
}
