import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

const __minimum_artifact_bytes = 100_000
const __maximum_artifact_bytes = 2 * 1024 * 1024
const __contract_id_prefix      = 'customer-e2e-'
const __contract_id_min_bytes   = 20
const __contract_id_max_bytes   = 96
const __bootstrap_secret_domain = 'lua-aegis/customer-e2e/bootstrap-secret/v1\0'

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

export interface customer_e2e_manifest_provenance {
  schema_version: unknown
  contract_id   : unknown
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
 * @description validate the public identifier binding an isolated customer-path build to its runtime.
 * @param {string} raw
 * @returns {string}
 */
export function customer_e2e_contract_id(raw: string): string {

  const __bytes = Buffer.byteLength(raw, 'utf8')
  if (
    __bytes < __contract_id_min_bytes
    || __bytes > __contract_id_max_bytes
    || !raw.startsWith(__contract_id_prefix)
    || !/^customer-e2e-[a-z0-9](?:[a-z0-9_-]*[a-z0-9])$/.test(raw)
  ) {
    throw new Error(
      'customer E2E contract ID must be a sanitized lowercase customer-e2e identifier',
    )
  }

  return raw

}

/**
 * @description derive the isolated runtime bootstrap secret from a validated public contract ID.
 * @param {string} raw_contract_id
 * @returns {string}
 */
export function customer_e2e_bootstrap_secret(raw_contract_id: string): string {

  const __contract_id = customer_e2e_contract_id(raw_contract_id)
  return createHash('sha256')
    .update(__bootstrap_secret_domain)
    .update(__contract_id)
    .digest('hex')

}

/**
 * @description derive the isolated bootstrap secret and reject an explicitly configured mismatch.
 * @param {string} raw_contract_id
 * @param {string | undefined} configured_secret
 * @returns {string}
 */
export function resolve_customer_e2e_bootstrap_secret(
  raw_contract_id : string,
  configured_secret: string | undefined,
): string {

  const __derived = customer_e2e_bootstrap_secret(raw_contract_id)
  if (configured_secret === undefined) return __derived

  const __configured_buffer = Buffer.from(configured_secret, 'utf8')
  const __derived_buffer    = Buffer.from(__derived, 'utf8')
  if (
    __configured_buffer.length !== __derived_buffer.length
    || !timingSafeEqual(__configured_buffer, __derived_buffer)
  ) {
    throw new Error('BOOTSTRAP_SECRET does not match the customer E2E contract ID')
  }

  return __derived

}

/**
 * @description require a schema-v2 artifact manifest to match the expected customer E2E contract.
 * @param {unknown} raw_manifest
 * @param {string} raw_expected_contract_id
 * @returns {string}
 */
export function require_customer_e2e_manifest_contract(
  raw_manifest            : unknown,
  raw_expected_contract_id: string,
): string {

  const __expected = customer_e2e_contract_id(raw_expected_contract_id)
  if (!raw_manifest || typeof raw_manifest !== 'object' || Array.isArray(raw_manifest)) {
    throw new Error('customer E2E artifact manifest is invalid')
  }

  const __manifest = raw_manifest as customer_e2e_manifest_provenance
  if (__manifest.schema_version !== 2) {
    throw new Error('customer E2E artifact manifest has no supported provenance contract')
  }
  if (typeof __manifest.contract_id !== 'string') {
    throw new Error('customer E2E artifact manifest is missing its provenance contract')
  }

  const __actual = customer_e2e_contract_id(__manifest.contract_id)
  if (__actual !== __expected) {
    throw new Error('customer E2E artifact contract does not match the expected runtime contract')
  }

  return __actual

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
 * @param {string | undefined} node_env - process environment used by the fail-closed production gate
 * @returns {string}
 */
export function customer_e2e_runtime_origin(
  production_origin: string,
  enabled          : string | undefined,
  raw_origin       : string | undefined,
  node_env         : string | undefined = process.env.NODE_ENV,
): string {

  if (node_env === 'production' || enabled !== '1') return production_origin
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
    '__AEGIS_SDK_HANDOFF_CIPHER_KEY__',
    '__AEGIS_SDK_HANDOFF_MAC_KEY__',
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
  const __handoff_cipher = createHmac('sha256', input.bootstrap_secret)
    .update('sdk-loader-handoff-cipher-v2')
    .digest('hex')
  const __handoff_mac = createHmac('sha256', input.bootstrap_secret)
    .update('sdk-loader-handoff-mac-v2')
    .digest('hex')

  const __patched = input.template_src
    .replace(/__AEGIS_BASE_URL__/g, __origin)
    .replace(/__AEGIS_BSDATA_HMAC_KEY__/g, __master)
    .replace(/__AEGIS_BSDATA_CIPHER_KEY__/g, __cipher)
    .replace(/__AEGIS_SDK_HANDOFF_CIPHER_KEY__/g, __handoff_cipher)
    .replace(/__AEGIS_SDK_HANDOFF_MAC_KEY__/g, __handoff_mac)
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
    '__AEGIS_SDK_HANDOFF_CIPHER_KEY__',
    '__AEGIS_SDK_HANDOFF_MAC_KEY__',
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
