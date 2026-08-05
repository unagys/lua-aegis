// - production Roblox MCP runner. Public-only preflight by default; customer execution requires explicit acknowledgement. - \\

import { createHash, randomUUID } from 'node:crypto'
import { pathToFileURL }          from 'node:url'

const __public_origin                 = 'https://loader.luaegis.net'
const __public_sdk_origin             = 'https://sdk.luaegis.net'
const __local_mcp_origin               = 'http://127.0.0.1:16384'
const __proof_prefix                  = '[LUA_AEGIS_PRODUCTION_MCP_E2E]'
const __maximum_public_response_bytes = 2_500_000
const __minimum_artifact_bytes        = 100_000
const __maximum_artifact_bytes        = 2_000_000
const __execution_timeout_ms          = 90_000
const __poll_interval_ms              = 1_000
const __uuid_pattern                  = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const __key_pattern                   = /^[A-Za-z0-9]{32}$/
const __sha256_pattern                = /^[0-9a-f]{64}$/
const __marker_pattern                = /^[A-Za-z0-9 ._:[\]-]{1,96}$/
const __placeholder_markers           = [
  '__AEGIS_BASE_URL__',
  '__AEGIS_BSDATA_HMAC_KEY__',
  '__AEGIS_BSDATA_CIPHER_KEY__',
  '__AEGIS_SDK_HANDOFF_CIPHER_KEY__',
  '__AEGIS_SDK_HANDOFF_MAC_KEY__',
  '__AEGIS_LOADER_VERSION__',
]
const __readable_artifact_markers     = [
  'local lua_aegis',
  'lua_aegis.config',
  'local __entry_user_key',
]

type fetch_fn = (input: string, init?: RequestInit) => Promise<Response>

interface mcp_client {
  clientId : string
  username?: string
  jobId   ?: string
  transport?: string
}

interface mcp_status {
  connected: boolean
  clients  : mcp_client[]
}

interface mcp_tool_response {
  result?: unknown
  error ?: unknown
}

/**
 * @description Stable, sanitized byte-level identity for a public loader response.
 */
export interface artifact_fingerprint {
  bytes : number
  sha256: string
}

/**
 * @description Publicly derivable scoped executor cache contract embedded by the loader bootstrap.
 */
export interface scoped_cache_contract {
  root: '__lgcache7' | '__lgcache8' | '__lgcache9'
  hash: string
}

/**
 * @description Public artifact evidence collected without a customer key or local executor action.
 */
export interface public_preflight_report {
  public_origin       : string
  sdk_origin          : string
  script_fingerprint  : string
  sdk                 : artifact_fingerprint
  bootstrap           : artifact_fingerprint
  live_luraph_artifact: artifact_fingerprint
  scoped_cache        : scoped_cache_contract
  checks              : {
    sdk_no_placeholders          : boolean
    bootstrap_no_placeholders    : boolean
    artifact_has_lph             : boolean
    artifact_no_placeholders     : boolean
    artifact_is_not_readable     : boolean
    bootstrap_binds_artifact_hash: boolean
  }
}

/**
 * @description Sanitized execution state gathered from executor console evidence.
 */
export interface execution_classification {
  classification   : 'hwid_mismatch' | 'connection_lost' | 'key_rejected' | 'payload_marker_observed' | 'incomplete' | 'timeout' | 'unknown'
  hwid_mismatch    : boolean
  connection_lost  : boolean
  key_status       : string | null
  sdk_attested     : boolean | null
  queue_on_teleport_available: boolean | null
  load_started     : boolean
  load_returned    : boolean
  load_succeeded   : boolean | null
  payload_marker_seen: boolean
  legacy_key_cleared: boolean | null
  cache_supported  : boolean | null
  cache_present    : boolean | null
  cache_hash_bound : boolean | null
  sanitized_output : string[]
}

function sha256(value: string): string {

  return createHash('sha256').update(value).digest('hex')

}

function fingerprint(value: string): artifact_fingerprint {

  return {
    bytes : Buffer.byteLength(value, 'utf8'),
    sha256: sha256(value),
  }

}

function assert_script_id(script_id: string): void {

  if (!__uuid_pattern.test(script_id)) {
    throw new Error('PRODUCTION_MCP_E2E_SCRIPT_ID must be a canonical UUID')
  }

}

function assert_key(key: string): void {

  if (!__key_pattern.test(key)) {
    throw new Error('PRODUCTION_MCP_E2E_KEY must be a 32-character alphanumeric key')
  }

}

function assert_expected_marker(marker: string): void {

  if (!__marker_pattern.test(marker)) {
    throw new Error('PRODUCTION_MCP_E2E_EXPECTED_MARKER must contain 1-96 safe marker characters')
  }

}

/**
 * @description Reject a production execution when the public SDK or loader bytes differ from the approved release.
 * @param {public_preflight_report} report - Fresh public artifact fingerprints.
 * @param {string} expected_sdk_sha256 - Approved public SDK SHA-256.
 * @param {string} expected_loader_sha256 - Approved public loader SHA-256.
 * @returns {void}
 */
export function assert_expected_public_identity(
  report                : public_preflight_report,
  expected_sdk_sha256   : string,
  expected_loader_sha256: string,
): void {

  if (!__sha256_pattern.test(expected_sdk_sha256)) {
    throw new Error('PRODUCTION_MCP_E2E_EXPECTED_SDK_SHA256 must be a lowercase SHA-256')
  }
  if (!__sha256_pattern.test(expected_loader_sha256)) {
    throw new Error('PRODUCTION_MCP_E2E_EXPECTED_LOADER_SHA256 must be a lowercase SHA-256')
  }
  if (report.sdk.sha256 !== expected_sdk_sha256) {
    throw new Error('public SDK identity drifted from the approved production release')
  }
  if (report.live_luraph_artifact.sha256 !== expected_loader_sha256) {
    throw new Error('public loader identity drifted from the approved production release')
  }

}

function public_url(path: string, origin: string): string {

  if (origin !== __public_origin && origin !== __public_sdk_origin) {
    throw new Error('production preflight refused an unknown public origin')
  }
  const __url = new URL(path, origin)
  if (__url.origin !== origin || __url.username || __url.password) {
    throw new Error('production preflight refused a non-public loader URL')
  }
  return __url.toString()

}

function assert_no_placeholders(value: string, source: string): void {

  for (const __marker of __placeholder_markers) {
    if (value.includes(__marker)) {
      throw new Error(`${source} contains unresolved loader placeholder ${__marker}`)
    }
  }

}

function assert_live_artifact(value: string): void {

  const __bytes = Buffer.byteLength(value, 'utf8')
  if (__bytes < __minimum_artifact_bytes || __bytes > __maximum_artifact_bytes) {
    throw new Error(`live Luraph artifact size ${__bytes} is outside the accepted range`)
  }
  if (!value.includes('LPH')) {
    throw new Error('live loader artifact does not contain the required LPH marker')
  }
  assert_no_placeholders(value, 'live Luraph artifact')
  for (const __marker of __readable_artifact_markers) {
    if (value.includes(__marker)) {
      throw new Error(`live Luraph artifact contains readable loader marker ${__marker}`)
    }
  }

}

function assert_bootstrap_provenance(bootstrap: string, artifact_sha256: string): void {

  assert_no_placeholders(bootstrap, 'public loader bootstrap')
  const __hashes = bootstrap.match(/\b[0-9a-f]{64}\b/gi) ?? []
  if (!__hashes.some(__hash => __hash.toLowerCase() === artifact_sha256)) {
    throw new Error('public loader bootstrap does not bind the fetched live Luraph artifact hash')
  }

}

function derive_scoped_cache_contract(bootstrap: string): scoped_cache_contract {

  const __counts = new Map<string, number>()
  for (const __match of bootstrap.matchAll(/\b[0-9a-f]{40}\b/gi)) {
    const __hash = __match[0].toLowerCase()
    __counts.set(__hash, (__counts.get(__hash) ?? 0) + 1)
  }
  const __hashes = [...__counts.entries()]
    .filter(([, __count]) => __count === 2)
    .map(([__hash]) => __hash)
  if (__hashes.length !== 1) {
    throw new Error('public loader bootstrap has no unambiguous scoped cache hash')
  }
  const __roots: Array<[scoped_cache_contract['root'], string]> = [
    ['__lgcache7', '95,95,108,103,99,97,99,104,101,55'],
    ['__lgcache8', '95,95,108,103,99,97,99,104,101,56'],
    ['__lgcache9', '95,95,108,103,99,97,99,104,101,57'],
  ]
  const __matched_roots = __roots.filter(([, __encoded]) => bootstrap.includes(__encoded))
  if (__matched_roots.length !== 1) {
    throw new Error('public loader bootstrap has no unambiguous scoped cache root')
  }
  return { root: __matched_roots[0][0], hash: __hashes[0] }

}

async function fetch_public_text(path: string, fetch_impl: fetch_fn, origin = __public_origin): Promise<string> {

  const __response = await fetch_impl(public_url(path, origin), {
    method  : 'GET',
    headers : { accept: 'text/plain' },
    redirect: 'error',
    signal  : AbortSignal.timeout(15_000),
  })
  if (!__response.ok) {
    throw new Error(`public loader fetch failed with HTTP ${__response.status}`)
  }
  const __advertised_size = Number(__response.headers.get('content-length') ?? '')
  if (Number.isFinite(__advertised_size) && __advertised_size > __maximum_public_response_bytes) {
    throw new Error('public loader response exceeded the maximum allowed size')
  }
  const __body = await __response.text()
  if (Buffer.byteLength(__body, 'utf8') > __maximum_public_response_bytes) {
    throw new Error('public loader response exceeded the maximum allowed size')
  }
  return __body

}

/**
 * @description Fetch and verify the public SDK, a script bootstrap, and the live Luraph artifact.
 * @param {string} script_id - non-secret script UUID used to read the public bootstrap.
 * @param {fetch_fn} fetch_impl - fetch implementation for production or deterministic tests.
 * @returns {Promise<public_preflight_report>} sanitized public artifact evidence.
 */
export async function preflight_public_artifacts(
  script_id : string,
  fetch_impl: fetch_fn = fetch,
): Promise<public_preflight_report> {

  assert_script_id(script_id)
  const [__sdk, __bootstrap, __artifact] = await Promise.all([
    fetch_public_text('/sdk/library.lua', fetch_impl, __public_sdk_origin),
    fetch_public_text(`/scripts/v4/loaders/${script_id}.lua`, fetch_impl),
    fetch_public_text('/scripts/v4/req/luaegisinit.luau', fetch_impl),
  ])

  if (Buffer.byteLength(__sdk, 'utf8') < 500) {
    throw new Error('public SDK response is unexpectedly small')
  }
  if (Buffer.byteLength(__bootstrap, 'utf8') < 500) {
    throw new Error('public loader bootstrap response is unexpectedly small')
  }
  assert_no_placeholders(__sdk, 'public SDK')
  assert_live_artifact(__artifact)
  const __artifact_fingerprint = fingerprint(__artifact)
  assert_bootstrap_provenance(__bootstrap, __artifact_fingerprint.sha256)
  const __scoped_cache = derive_scoped_cache_contract(__bootstrap)

  return {
    public_origin      : __public_origin,
    sdk_origin         : __public_sdk_origin,
    script_fingerprint : sha256(script_id).slice(0, 16),
    sdk                : fingerprint(__sdk),
    bootstrap          : fingerprint(__bootstrap),
    live_luraph_artifact: __artifact_fingerprint,
    scoped_cache        : __scoped_cache,
    checks             : {
      sdk_no_placeholders          : true,
      bootstrap_no_placeholders    : true,
      artifact_has_lph             : true,
      artifact_no_placeholders     : true,
      artifact_is_not_readable     : true,
      bootstrap_binds_artifact_hash: true,
    },
  }

}

function parse_mcp_status(value: unknown): mcp_status {

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('executor MCP status is malformed')
  }
  const __status = value as { connected?: unknown; clients?: unknown }
  if (typeof __status.connected !== 'boolean' || !Array.isArray(__status.clients)) {
    throw new Error('executor MCP status is malformed')
  }
  const __clients: mcp_client[] = []
  for (const __candidate of __status.clients) {
    if (!__candidate || typeof __candidate !== 'object' || Array.isArray(__candidate)) {
      throw new Error('executor MCP client is malformed')
    }
    const __client = __candidate as { clientId?: unknown; username?: unknown; jobId?: unknown; transport?: unknown }
    if (typeof __client.clientId !== 'string' || __client.clientId.length === 0 || __client.clientId.length > 256) {
      throw new Error('executor MCP client is missing a valid identifier')
    }
    __clients.push({
      clientId : __client.clientId,
      username : typeof __client.username === 'string' ? __client.username : undefined,
      jobId    : typeof __client.jobId === 'string' ? __client.jobId : undefined,
      transport: typeof __client.transport === 'string' ? __client.transport : undefined,
    })
  }
  return { connected: __status.connected, clients: __clients }

}

/**
 * @description Select exactly one currently connected local executor client without an operator-supplied selector.
 * @param {mcp_status} status - validated status response from the loopback MCP server.
 * @returns {mcp_client} the only connected executor client.
 */
export function select_single_mcp_client(status: mcp_status): mcp_client {

  if (!status.connected || status.clients.length === 0) {
    throw new Error('no executor MCP client is connected')
  }
  if (status.clients.length !== 1) {
    throw new Error('production execution requires exactly one connected executor MCP client')
  }
  return status.clients[0]

}

function lua_string(value: string): string {

  return JSON.stringify(value)

}

/**
 * @description Build a normal-user SDK execution payload that never directly invokes a loader URL.
 * @param {string} run_id - opaque execution correlation identifier.
 * @param {string} script_id - script UUID provided to the public SDK.
 * @param {string} key - key held only in memory and sent to the local executor MCP.
 * @param {scoped_cache_contract} scoped_cache - cache path contract derived from the public bootstrap.
 * @param {string} sdk_sha256 - public SDK digest required before the key may be checked.
 * @param {string} artifact_sha256 - public live artifact digest required for cache binding proof.
 * @returns {string} Luau source for a single SDK check-and-load attempt.
 */
export function build_sdk_executor_code(
  run_id        : string,
  script_id     : string,
  key           : string,
  scoped_cache  : scoped_cache_contract,
  sdk_sha256    : string,
  artifact_sha256: string,
): string {

  assert_script_id(script_id)
  assert_key(key)
  if (!/^[0-9a-f]{64}$/.test(sdk_sha256) || !/^[0-9a-f]{64}$/.test(artifact_sha256)) {
    throw new Error('live artifact SHA-256 must be a lowercase hexadecimal digest')
  }
  return `
local __run_id = ${lua_string(run_id)}
local __proof_prefix = ${lua_string(__proof_prefix)}
local __sdk_url = ${lua_string(`${__public_sdk_origin}/sdk/library.lua`)}
local __script_id = ${lua_string(script_id)}
local __key = ${lua_string(key)}
local __cache_root = ${lua_string(scoped_cache.root)}
local __cache_tag = ${lua_string(scoped_cache.hash)}
local __sdk_sha256 = ${lua_string(sdk_sha256)}
local __artifact_sha256 = ${lua_string(artifact_sha256)}

local function __emit(__stage, __extra)
    print(__proof_prefix .. " run=" .. __run_id .. " stage=" .. __stage .. " " .. __extra)
end

local function __queue_on_teleport_available()
    if type(queue_on_teleport) == "function" then return true end
    if type(queueonteleport) == "function" then return true end
    return type(syn) == "table" and type(syn.queue_on_teleport) == "function"
end

local function __legacy_key_cleared()
    local __bare_ok, __bare_value = pcall(function() return script_key end)
    local __env_ok, __env_value = pcall(function()
        if type(getgenv) ~= "function" then return nil end
        local __env = getgenv()
        return type(__env) == "table" and rawget(__env, "script_key") or nil
    end)
    return (not __bare_ok or __bare_value == nil) and (not __env_ok or __env_value == nil)
end

local function __normalize_hash(__value)
    if type(__value) ~= "string" then return nil end
    local __normalized = string.lower(__value):gsub("^sha256:", ""):gsub("%s", "")
    if #__normalized == 64 and not __normalized:find("[^0-9a-f]") then return __normalized end
    return nil
end

local function __calculate_cache_hash(__source)
    local __candidates = {}
    pcall(function()
        if type(crypt) == "table" and type(crypt.hash) == "function" then
            table.insert(__candidates, function() return crypt.hash(__source, "sha256") end)
        end
        if type(syn) == "table" and type(syn.crypt) == "table" and type(syn.crypt.hash) == "function" then
            table.insert(__candidates, function() return syn.crypt.hash(__source, "sha256") end)
        end
        if type(sha256) == "function" then
            table.insert(__candidates, function() return sha256(__source) end)
        end
    end)
    for _, __candidate in ipairs(__candidates) do
        local __ok, __value = pcall(__candidate)
        local __normalized = __ok and __normalize_hash(__value) or nil
        if __normalized then return __normalized end
    end
    return nil
end

local function __cache_evidence()
    if type(isfile) ~= "function" then return false, false, nil end
    local __folder_path = __cache_root .. "/bsloader/" .. __cache_tag .. ".lua"
    local __flat_path = __cache_root .. "_" .. __cache_tag .. ".lua"
    local __path = nil
    for _, __candidate in ipairs({ __folder_path, __flat_path }) do
        local __exists_ok, __exists = pcall(isfile, __candidate)
        if __exists_ok and __exists == true then
            __path = __candidate
            break
        end
    end
    if __path == nil then return true, false, nil end
    if type(readfile) ~= "function" then return true, true, nil end
    local __read_ok, __source = pcall(readfile, __path)
    if not __read_ok or type(__source) ~= "string" then return true, true, false end
    local __actual_hash = __calculate_cache_hash(__source)
    if __actual_hash == nil then return true, true, nil end
    return true, true, __actual_hash == __artifact_sha256
end

task.spawn(function()
    local __queue_available = __queue_on_teleport_available()
    __emit("queue_capability", "queue_on_teleport_available=" .. tostring(__queue_available))

    pcall(function()
        if type(getgenv) ~= "function" then return end
        local __env = getgenv()
        if type(__env) == "table" then __env.__lua_aegis_production_mcp_run_id = __run_id end
    end)

    local __ok, __failure = pcall(function()
        local __sdk_source = game:HttpGet(__sdk_url)
        local __sdk_actual_hash = __calculate_cache_hash(__sdk_source)
        local __sdk_supported = __sdk_actual_hash ~= nil
        local __sdk_matched = __sdk_actual_hash == __sdk_sha256
        __emit("sdk_attestation", "supported=" .. tostring(__sdk_supported)
            .. " matched=" .. tostring(__sdk_matched))
        if not __sdk_matched then return end

        local __api = assert(loadstring(__sdk_source))()
        __api.script_id = __script_id
        local __status = __api.check_key(__key)
        local __status_code = "UNKNOWN"
        if type(__status) == "table" and type(__status.code) == "string" then
            local __known_codes = {
                KEY_VALID = true,
                KEY_INCORRECT = true,
                KEY_HWID_LOCKED = true,
                KEY_EXPIRED = true,
                KEY_BANNED = true,
                KEY_FROZEN = true,
                REQUEST_FAILED = true,
            }
            if __known_codes[__status.code] then __status_code = __status.code end
        end
        __emit("key_check", "code=" .. __status_code)
        if __status_code ~= "KEY_VALID" then return end

        __emit("load_script_started", "sdk_handoff=true")
        local __loaded_ok = pcall(__api.load_script)
        __emit("load_script_returned", "ok=" .. tostring(__loaded_ok))
        __emit("legacy_key", "cleared=" .. tostring(__legacy_key_cleared()))
        local __cache_supported, __cache_present, __cache_hash_bound = __cache_evidence()
        __emit("cache_evidence", "supported=" .. tostring(__cache_supported)
            .. " present=" .. tostring(__cache_present)
            .. " hash_bound=" .. tostring(__cache_hash_bound))
    end)
    pcall(function()
        if type(getgenv) ~= "function" then return end
        local __env = getgenv()
        if type(__env) == "table" and rawget(__env, "__lua_aegis_production_mcp_run_id") == __run_id then
            __env.__lua_aegis_production_mcp_run_id = nil
        end
    end)
    if not __ok then
        __emit("sdk_failure", "safe_error=true")
    end
end)
`

}

function redact_text(value: string, secret: string): string {

  let __redacted = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
  if (secret.length > 0) __redacted = __redacted.split(secret).join('[REDACTED_KEY]')
  return __redacted
    .replace(/\b[A-Za-z0-9]{32}\b/g, '[REDACTED_KEY]')
    .replace(/\b[0-9a-f]{64}\b/gi, '[REDACTED_TOKEN]')
    .slice(0, 512)

}

function assert_secret_absent(value: string, secret: string, source: string): void {

  if (secret.length > 0 && value.includes(secret)) {
    throw new Error(`${source} contained the supplied key; evidence was withheld`)
  }

}

function canonical_proof_line(line: string, expected_run_id?: string): string | null {

  const __proof_at = line.indexOf(__proof_prefix)
  if (__proof_at < 0) return null
  const __proof = line
    .slice(__proof_at)
    .replace(/<\/log>.*$/i, '')
    .trim()
  const __match = __proof.match(/^\[LUA_AEGIS_PRODUCTION_MCP_E2E\] run=([A-Za-z0-9._:-]{1,96}) stage=([a-z_]+) (.+)$/)
  if (!__match) return null
  const [, __run_id, __stage, __fields] = __match
  if (expected_run_id && __run_id !== expected_run_id) return null

  const __allowed_fields: Record<string, RegExp> = {
    executor_identity  : /^potassium=(?:true|false) queue_on_teleport_available=(?:true|false)$/,
    queue_capability   : /^queue_on_teleport_available=(?:true|false)$/,
    sdk_attestation    : /^supported=(?:true|false) matched=(?:true|false)$/,
    key_check          : /^code=(?:KEY_VALID|KEY_INCORRECT|KEY_HWID_LOCKED|KEY_EXPIRED|KEY_BANNED|KEY_FROZEN|REQUEST_FAILED|UNKNOWN)$/,
    load_script_started: /^sdk_handoff=true$/,
    load_script_returned: /^ok=(?:true|false)$/,
    legacy_key         : /^cleared=(?:true|false)$/,
    cache_evidence     : /^supported=(?:true|false) present=(?:true|false) hash_bound=(?:true|false|nil)$/,
    sdk_failure        : /^safe_error=true$/,
    payload_marker     : /^observed=true$/,
  }
  if (!__allowed_fields[__stage]?.test(__fields)) return null
  return `${__proof_prefix} run=${__run_id} stage=${__stage} ${__fields}`

}

interface console_log_record {
  time   : number
  content: string
}

function console_log_records(raw: string): console_log_record[] {

  const __records: console_log_record[] = []
  for (const __match of raw.matchAll(/<log\b[^>]*\btime=\{([0-9.]+)\}[^>]*>([\s\S]*?)<\/log>/gi)) {
    const __time = Number(__match[1])
    if (Number.isFinite(__time)) __records.push({ time: __time, content: __match[2] })
  }
  return __records

}

/**
 * @description Return the newest timestamp whose exact log record contains the expected payload marker.
 * @param {string} raw - untrusted console output returned by the local MCP.
 * @param {string} expected_marker - safe run-bound marker required in the same console record.
 * @returns {number} newest matching timestamp, or zero when no exact record matches.
 */
export function latest_exact_marker_time(raw: string, expected_marker: string): number {

  assert_expected_marker(expected_marker.split(' run=')[0] ?? '')
  return Math.max(0, ...console_log_records(raw)
    .filter(__record => __record.content.includes(expected_marker))
    .map(__record => __record.time))

}

/**
 * @description Convert untrusted console output into bounded canonical evidence with no raw field retention.
 * @param {string} raw - untrusted console output returned by the local MCP.
 * @param {string} secret - in-memory key that must never enter evidence.
 * @param {string} expected_run_id - optional run identifier that every retained proof stage must match.
 * @returns {string[]} bounded canonical console evidence.
 */
export function sanitize_executor_output(raw: string, secret: string, expected_run_id?: string): string[] {

  assert_secret_absent(raw, secret, 'captured executor output')
  const __canonical = raw
    .split(/\r?\n/)
    .map(__line => canonical_proof_line(__line, expected_run_id))
    .filter((__line): __line is string => __line !== null)
  if (!expected_run_id && /hwid[ _-]*(?:mis+match|mismatch)|hardware[ _-]*id[ _-]*mismatch/i.test(raw)) {
    __canonical.push(`${__proof_prefix} diagnostic=hwid_mismatch`)
  }
  if (!expected_run_id && /connection[ _-]*lost/i.test(raw)) {
    __canonical.push(`${__proof_prefix} diagnostic=connection_lost`)
  }
  return [...new Set(__canonical)].slice(-80)

}

/**
 * @description Classify sanitized executor evidence without conflating hardware binding and transport failures.
 * @param {string[]} lines - sanitized relevant console lines.
 * @returns {execution_classification} distinct HWID and connection state with terminal classification.
 */
export function classify_executor_output(lines: string[], payload_marker_seen = false): execution_classification {

  const __joined           = lines.join('\n')
  const __key_match        = __joined.match(/stage=key_check\s+code=([A-Z_]+)/)
  const __key_status       = __key_match?.[1] ?? null
  const __sdk_match        = __joined.match(/stage=sdk_attestation\s+supported=(true|false)\s+matched=(true|false)/)
  const __queue_match      = __joined.match(/stage=queue_capability\s+queue_on_teleport_available=(true|false)/)
  const __sdk_attested     = __sdk_match?.[2] === 'true'
    ? true
    : __sdk_match?.[2] === 'false'
      ? false
      : null
  const __queue_available  = __queue_match?.[1] === 'true'
    ? true
    : __queue_match?.[1] === 'false'
      ? false
      : null
  const __hwid_mismatch    = __key_status === 'KEY_HWID_LOCKED'
    || /hwid[ _-]*(?:mis+match|mismatch)|hardware[ _-]*id[ _-]*mismatch/i.test(__joined)
  const __connection_lost  = __key_status === 'REQUEST_FAILED'
    || /connection[ _-]*lost/i.test(__joined)
  const __load_started     = __joined.includes('stage=load_script_started')
  const __load_match       = __joined.match(/stage=load_script_returned\s+ok=(true|false)/)
  const __load_returned    = __load_match !== null
  const __load_succeeded   = __load_match?.[1] === 'true'
    ? true
    : __load_match?.[1] === 'false'
      ? false
      : null
  const __legacy_match     = __joined.match(/stage=legacy_key\s+cleared=(true|false)/)
  const __cache_match      = __joined.match(/stage=cache_evidence\s+supported=(true|false)\s+present=(true|false)\s+hash_bound=(true|false|nil)/)
  const __legacy_key_cleared = __legacy_match?.[1] === 'true'
    ? true
    : __legacy_match?.[1] === 'false'
      ? false
      : null
  const __cache_supported = __cache_match?.[1] === 'true'
    ? true
    : __cache_match?.[1] === 'false'
      ? false
      : null
  const __cache_present = __cache_match?.[2] === 'true'
    ? true
    : __cache_match?.[2] === 'false'
      ? false
      : null
  const __cache_hash_bound = __cache_match?.[3] === 'true'
    ? true
    : __cache_match?.[3] === 'false'
      ? false
      : null
  const __cache_evidence_valid = __cache_supported === true
    && ((__cache_present === false && __cache_hash_bound === null)
      || (__cache_present === true && __cache_hash_bound === true))
  const __execution_proven = __sdk_attested === true
    && __queue_available === true
    && __key_status === 'KEY_VALID'
    && __load_started
    && __load_returned
    && __load_succeeded === true
    && payload_marker_seen
    && __legacy_key_cleared === true
    && __cache_evidence_valid
  const __classification = __hwid_mismatch
    ? 'hwid_mismatch'
    : __connection_lost
      ? 'connection_lost'
      : __key_status !== null && __key_status !== 'KEY_VALID'
        ? 'key_rejected'
        : __execution_proven
          ? 'payload_marker_observed'
          : __load_returned && (payload_marker_seen || __legacy_key_cleared !== true || !__cache_evidence_valid)
            ? 'incomplete'
            : __key_status === 'KEY_VALID' || __load_started
              ? 'timeout'
              : 'unknown'
  return {
    classification  : __classification,
    hwid_mismatch   : __hwid_mismatch,
    connection_lost : __connection_lost,
    key_status      : __key_status,
    sdk_attested    : __sdk_attested,
    queue_on_teleport_available: __queue_available,
    load_started    : __load_started,
    load_returned   : __load_returned,
    load_succeeded  : __load_succeeded,
    payload_marker_seen,
    legacy_key_cleared: __legacy_key_cleared,
    cache_supported  : __cache_supported,
    cache_present    : __cache_present,
    cache_hash_bound : __cache_hash_bound,
    sanitized_output: lines,
  }

}

async function request_local_mcp(
  body  : Record<string, unknown>,
  secret: string,
): Promise<mcp_tool_response> {

  const __response = await fetch(`${__local_mcp_origin}/api/tool`, {
    method : 'POST',
    headers: { 'content-type': 'application/json' },
    body   : JSON.stringify(body),
    signal : AbortSignal.timeout(15_000),
  })
  const __raw = await __response.text()
  assert_secret_absent(__raw, secret, 'executor MCP response')
  if (!__response.ok) {
    throw new Error(`executor MCP request failed with HTTP ${__response.status}`)
  }
  let __parsed: mcp_tool_response
  try {
    __parsed = JSON.parse(__raw) as mcp_tool_response
  } catch {
    throw new Error('executor MCP returned malformed JSON')
  }
  if (__parsed.error !== undefined && __parsed.error !== null) {
    throw new Error('executor MCP rejected the request')
  }
  return __parsed

}

async function fetch_single_mcp_client(): Promise<mcp_client> {

  const __response = await fetch(`${__local_mcp_origin}/api/status`, {
    method : 'GET',
    signal : AbortSignal.timeout(10_000),
  })
  if (!__response.ok) {
    throw new Error(`executor MCP status failed with HTTP ${__response.status}`)
  }
  return select_single_mcp_client(parse_mcp_status(await __response.json()))

}

async function read_console_filter(client_id: string, filter: string, secret: string): Promise<string> {

  const __response = await request_local_mcp({
    type    : 'get-console-output',
    clientId: client_id,
    limit   : 200,
    filter,
  }, secret)
  return typeof __response.result === 'string' ? __response.result : ''

}

function latest_diagnostic_time(raw: string, pattern: RegExp): number {

  return Math.max(0, ...console_log_records(raw)
    .filter(__record => pattern.test(__record.content))
    .map(__record => __record.time))

}

interface console_baseline {
  marker_time    : number
  hwid_time      : number
  connection_time: number
}

async function capture_console_baseline(
  client_id     : string,
  runtime_marker: string,
  secret        : string,
): Promise<console_baseline> {

  const [__marker, __hwid_upper, __hwid_lower, __connection_upper, __connection_lower] = await Promise.all([
    read_console_filter(client_id, runtime_marker, secret),
    read_console_filter(client_id, 'HWID', secret),
    read_console_filter(client_id, 'hwid', secret),
    read_console_filter(client_id, 'Connection lost', secret),
    read_console_filter(client_id, 'connection lost', secret),
  ])
  return {
    marker_time    : latest_exact_marker_time(__marker, runtime_marker),
    hwid_time      : latest_diagnostic_time(`${__hwid_upper}\n${__hwid_lower}`, /hwid[ _-]*(?:mis+match|mismatch)|hardware[ _-]*id[ _-]*mismatch/i),
    connection_time: latest_diagnostic_time(`${__connection_upper}\n${__connection_lower}`, /connection[ _-]*lost/i),
  }

}

async function verify_potassium_executor(client_id: string): Promise<void> {

  const __probe_id = `probe-${randomUUID()}`
  const __code = `
local __name = ""
pcall(function()
    local __identify = identifyexecutor or getexecutorname
    if type(__identify) == "function" then __name = tostring(__identify()) end
end)
local __potassium = string.find(string.lower(__name), "potassium", 1, true) ~= nil
local __queue = type(queue_on_teleport) == "function"
    or type(queueonteleport) == "function"
    or (type(syn) == "table" and type(syn.queue_on_teleport) == "function")
print(${lua_string(__proof_prefix)} .. " run=" .. ${lua_string(__probe_id)}
    .. " stage=executor_identity potassium=" .. tostring(__potassium)
    .. " queue_on_teleport_available=" .. tostring(__queue))
`
  await request_local_mcp({ type: 'execute', clientId: client_id, code: __code }, '')
  const __deadline_at = Date.now() + 10_000
  while (Date.now() < __deadline_at) {
    const __raw   = await read_console_filter(client_id, __probe_id, '')
    const __lines = sanitize_executor_output(__raw, '', __probe_id)
    const __proof = __lines.find(__line => __line.includes('stage=executor_identity'))
    if (__proof) {
      if (!__proof.endsWith('potassium=true queue_on_teleport_available=true')) {
        throw new Error('connected executor is not an accepted Potassium rejoin target')
      }
      return
    }
    await sleep(250)
  }
  throw new Error('connected executor identity probe timed out')

}

async function read_console_filters(
  client_id: string,
  run_id   : string,
  secret   : string,
  runtime_marker: string,
  baseline : console_baseline,
): Promise<{ lines: string[]; marker_seen: boolean }> {

  const [__run, __marker, __hwid_upper, __hwid_lower, __connection_upper, __connection_lower] = await Promise.all([
    read_console_filter(client_id, run_id, secret),
    read_console_filter(client_id, runtime_marker, secret),
    read_console_filter(client_id, 'HWID', secret),
    read_console_filter(client_id, 'hwid', secret),
    read_console_filter(client_id, 'Connection lost', secret),
    read_console_filter(client_id, 'connection lost', secret),
  ])
  const __lines = sanitize_executor_output(__run, secret, run_id)
  const __marker_seen = latest_exact_marker_time(__marker, runtime_marker) > baseline.marker_time
  const __hwid_time = latest_diagnostic_time(`${__hwid_upper}\n${__hwid_lower}`, /hwid[ _-]*(?:mis+match|mismatch)|hardware[ _-]*id[ _-]*mismatch/i)
  const __connection_time = latest_diagnostic_time(`${__connection_upper}\n${__connection_lower}`, /connection[ _-]*lost/i)
  if (__hwid_time > baseline.hwid_time) __lines.push(`${__proof_prefix} diagnostic=hwid_mismatch`)
  if (__connection_time > baseline.connection_time) __lines.push(`${__proof_prefix} diagnostic=connection_lost`)
  if (__marker_seen) __lines.push(`${__proof_prefix} run=${run_id} stage=payload_marker observed=true`)
  return { lines: __lines, marker_seen: __marker_seen }

}

function is_terminal_execution(result: execution_classification): boolean {

  return result.classification === 'hwid_mismatch'
    || result.classification === 'connection_lost'
    || result.classification === 'key_rejected'
    || result.classification === 'payload_marker_observed'

}

async function sleep(milliseconds: number): Promise<void> {

  await new Promise(resolve => setTimeout(resolve, milliseconds))

}

async function execute_via_public_sdk(
  script_id      : string,
  key            : string,
  expected_marker: string,
  preflight      : public_preflight_report,
): Promise<{ client_fingerprint: string; result: execution_classification }> {

  const __client = await fetch_single_mcp_client()
  await verify_potassium_executor(__client.clientId)
  const __run_id = `production-${randomUUID()}`
  const __runtime_marker = `${expected_marker} run=${__run_id}`
  const __baseline = await capture_console_baseline(__client.clientId, __runtime_marker, key)
  await request_local_mcp({
    type    : 'execute',
    clientId: __client.clientId,
    code    : build_sdk_executor_code(
      __run_id,
      script_id,
      key,
      preflight.scoped_cache,
      preflight.sdk.sha256,
      preflight.live_luraph_artifact.sha256,
    ),
  }, key)

  const __deadline_at = Date.now() + __execution_timeout_ms
  let __latest = classify_executor_output([])
  while (Date.now() < __deadline_at) {
    const __console = await read_console_filters(
      __client.clientId,
      __run_id,
      key,
      __runtime_marker,
      __baseline,
    )
    __latest = classify_executor_output(__console.lines, __console.marker_seen)
    if (is_terminal_execution(__latest)) break
    await sleep(__poll_interval_ms)
  }
  if (!is_terminal_execution(__latest)) {
    __latest = {
      ...__latest,
      classification: __latest.classification === 'incomplete'
        || __latest.payload_marker_seen
        || __latest.load_returned
        ? 'incomplete'
        : 'timeout',
    }
  }
  return {
    client_fingerprint: sha256(__client.clientId).slice(0, 16),
    result            : __latest,
  }

}

function redact_error(error: unknown, secret: string): string {

  const __message = error instanceof Error ? error.message : 'unknown production MCP E2E failure'
  return redact_text(__message, secret)

}

async function main(): Promise<void> {

  const __script_id = process.env.PRODUCTION_MCP_E2E_SCRIPT_ID ?? ''
  assert_script_id(__script_id)
  const __preflight = await preflight_public_artifacts(__script_id)
  const __execution_requested = process.env.PRODUCTION_MCP_E2E === '1'
    && process.env.PRODUCTION_MCP_E2E_DRY_RUN !== '1'
  if (__execution_requested && process.env.PRODUCTION_MCP_E2E_DISPOSABLE_FIXTURE !== '1') {
    throw new Error('production execution requires explicit disposable-fixture acknowledgement')
  }
  if (__execution_requested) {
    assert_expected_public_identity(
      __preflight,
      process.env.PRODUCTION_MCP_E2E_EXPECTED_SDK_SHA256 ?? '',
      process.env.PRODUCTION_MCP_E2E_EXPECTED_LOADER_SHA256 ?? '',
    )
  }
  const __execution_authorized = __execution_requested
    && process.env.PRODUCTION_MCP_E2E_DISPOSABLE_FIXTURE === '1'
  if (!__execution_authorized) {
    console.log(`[ - PRODUCTION_MCP_E2E - ] ${JSON.stringify({
      mode     : 'preflight',
      executed : false,
      preflight: __preflight,
    })}`)
    return
  }

  const __key = process.env.PRODUCTION_MCP_E2E_KEY ?? ''
  assert_key(__key)
  const __expected_marker = process.env.PRODUCTION_MCP_E2E_EXPECTED_MARKER ?? ''
  assert_expected_marker(__expected_marker)
  const __execution = await execute_via_public_sdk(__script_id, __key, __expected_marker, __preflight)
  console.log(`[ - PRODUCTION_MCP_E2E - ] ${JSON.stringify({
    mode     : 'execution',
    executed : true,
    success  : __execution.result.classification === 'payload_marker_observed',
    preflight: __preflight,
    execution: __execution,
  })}`)
  if (__execution.result.classification !== 'payload_marker_observed') {
    process.exitCode = 2
  }

}

function invoked_directly(): boolean {

  const __entry = process.argv[1]
  return typeof __entry === 'string' && import.meta.url === pathToFileURL(__entry).href

}

if (invoked_directly()) {
  const __key = process.env.PRODUCTION_MCP_E2E_KEY ?? ''
  main().catch(error => {
    console.error(`[ - PRODUCTION_MCP_E2E - ] ${redact_error(error, __key)}`)
    process.exitCode = 1
  })
}
