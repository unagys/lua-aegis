import { createHash, createHmac } from 'node:crypto'

const __minimum_artifact_bytes = 100_000
const __maximum_artifact_bytes = 2 * 1024 * 1024

export interface customer_e2e_patch_input {
  template_src    : string
  origin           : string
  bootstrap_secret: string
  loader_version   : number
}

export interface customer_e2e_artifact_input {
  artifact_src: string
  branding_src: string
  template_src: string
  patched_src : string
}

function __is_private_ipv4(hostname: string): boolean {

  const __parts = hostname.split('.').map(part => Number(part))
  if (__parts.length !== 4 || __parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false
  }

  return __parts[0] === 10 ||
    (__parts[0] === 172 && __parts[1] >= 16 && __parts[1] <= 31) ||
    (__parts[0] === 192 && __parts[1] === 168) ||
    __parts[0] === 127

}

/**
 * @description validate and normalize the local origin used by the customer-path E2E build.
 * @param {string} raw
 * @returns {string}
 */
export function customer_e2e_origin(raw: string): string {

  let __url: URL
  try {
    __url = new URL(raw)
  } catch {
    throw new Error('E2E loader origin must be a valid URL')
  }

  if (__url.protocol !== 'http:') {
    throw new Error('E2E loader origin must use HTTP on the isolated local network')
  }
  if (__url.username || __url.password || __url.search || __url.hash) {
    throw new Error('E2E loader origin cannot contain credentials, a query, or a fragment')
  }
  if (__url.pathname !== '/' || !__url.port) {
    throw new Error('E2E loader origin must contain only a host and explicit port')
  }

  const __host = __url.hostname.toLowerCase()
  const __safe = __host === 'localhost' || __host === '[::1]' || __is_private_ipv4(__host)
  if (!__safe) {
    throw new Error('E2E loader origin must use loopback or an RFC1918 IPv4 address')
  }

  return __url.origin

}

/**
 * @description select the normal production loader origin unless the isolated customer E2E runtime
 *   is explicitly enabled. The E2E branch still requires a validated loopback or RFC1918 HTTP origin.
 * @param {string} production_origin - normal public loader origin
 * @param {string | undefined} enabled - isolated runtime flag
 * @param {string | undefined} raw_origin - requested isolated runtime origin
 * @returns {string}
 */
export function customer_e2e_runtime_origin(
  production_origin: string,
  enabled          : string | undefined,
  raw_origin       : string | undefined,
): string {

  if (enabled !== '1') return production_origin
  return customer_e2e_origin(raw_origin ?? '')

}

/**
 * @description return a SHA-256 digest for sanitized build correlation.
 * @param {string | Buffer} value
 * @returns {string}
 */
export function customer_e2e_sha256(value: string | Buffer): string {

  return createHash('sha256').update(value).digest('hex')

}

/**
 * @description substitute the local customer-path build values into the loader template.
 * @param {customer_e2e_patch_input} input
 * @returns {string}
 */
export function patch_customer_e2e_template(input: customer_e2e_patch_input): string {

  if (!input.bootstrap_secret) throw new Error('BOOTSTRAP_SECRET is required for the E2E loader build')
  if (!Number.isSafeInteger(input.loader_version) || input.loader_version <= 0) {
    throw new Error('E2E loader version must be a positive integer')
  }

  const __origin = customer_e2e_origin(input.origin)
  const __required = [
    '__AEGIS_BASE_URL__',
    '__AEGIS_BSDATA_HMAC_KEY__',
    '__AEGIS_BSDATA_CIPHER_KEY__',
    '__AEGIS_LOADER_VERSION__',
  ]
  for (const __placeholder of __required) {
    if (!input.template_src.includes(__placeholder)) {
      throw new Error(`loader template is missing ${__placeholder}`)
    }
  }

  const __master = createHmac('sha256', input.bootstrap_secret)
    .update('bsdata-master-v1')
    .digest('hex')
  const __cipher = createHmac('sha256', input.bootstrap_secret)
    .update('bsdata-cipher-v1')
    .digest('hex')

  const __patched = input.template_src
    .replace(/__AEGIS_BASE_URL__/g, __origin)
    .replace(/__AEGIS_BSDATA_HMAC_KEY__/g, __master)
    .replace(/__AEGIS_BSDATA_CIPHER_KEY__/g, __cipher)
    .replace(/__AEGIS_LOADER_VERSION__/g, String(input.loader_version))

  for (const __placeholder of __required) {
    if (__patched.includes(__placeholder)) {
      throw new Error(`loader template still contains ${__placeholder}`)
    }
  }

  return __patched

}

/**
 * @description reject incomplete, readable, stale, or malformed customer-path artifacts.
 * @param {customer_e2e_artifact_input} input
 * @returns {void}
 */
export function validate_customer_e2e_artifact(input: customer_e2e_artifact_input): void {

  const __size = Buffer.byteLength(input.artifact_src, 'utf8')
  if (__size < __minimum_artifact_bytes || __size > __maximum_artifact_bytes) {
    throw new Error(`E2E loader artifact size ${__size} is outside the accepted range`)
  }
  if (!input.artifact_src.startsWith(input.branding_src)) {
    throw new Error('E2E loader artifact is missing the loader branding prefix')
  }
  if (!input.artifact_src.includes('LPH')) {
    throw new Error('E2E loader artifact does not contain the expected protected VM marker')
  }
  if (input.artifact_src === input.template_src || input.artifact_src === input.patched_src) {
    throw new Error('E2E loader artifact matches readable loader source')
  }

  const __forbidden = [
    '__AEGIS_BASE_URL__',
    '__AEGIS_BSDATA_HMAC_KEY__',
    '__AEGIS_BSDATA_CIPHER_KEY__',
    '__AEGIS_LOADER_VERSION__',
    'local lua_aegis',
    'lua_aegis.config',
    'local __entry_user_key',
  ]
  for (const __marker of __forbidden) {
    if (input.artifact_src.includes(__marker)) {
      throw new Error(`E2E loader artifact contains readable marker ${__marker}`)
    }
  }

}
