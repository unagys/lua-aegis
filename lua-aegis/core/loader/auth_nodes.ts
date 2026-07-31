import { loader_contract,
         type loader_contract_snapshot } from '@core/loader/loader_version'

const __probe_timeout_ms = 2_000
const __probe_cache_ms   = 30_000

interface auth_node_health {
  healthy         ?: unknown
  isdown          ?: unknown
  loader_contract ?: unknown
}

interface probe_cache_entry {
  at      : number
  contract: string
  result  : Promise<boolean>
}

interface auth_node_compatibility {
  live       : string[]
  unavailable: string[]
}

const __probe_cache = new Map<string, probe_cache_entry>()

function __health_url(node: string): string | null {

  try {
    const __url          = new URL(node)
    const __is_https     = __url.protocol === 'https:'
    const __is_dev_http  = process.env.NODE_ENV !== 'production' && __url.protocol === 'http:'
    const __host_allowed = process.env.NODE_ENV !== 'production'
      || __url.hostname === 'luaegis.net'
      || __url.hostname.endsWith('.luaegis.net')

    if ((!__is_https && !__is_dev_http)
      || !__host_allowed
      || __url.username !== ''
      || __url.password !== ''
      || __url.pathname !== '/'
      || __url.search !== ''
      || __url.hash !== '') return null

    return new URL('/system/health', __url).toString()
  } catch {
    return null
  }

}

function __matches_loader_contract(value: unknown, expected: loader_contract_snapshot): boolean {

  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const __actual = value as Record<string, unknown>

  return __actual.min_loader_version === expected.min_loader_version
    && __actual.format2_min_loader_version === expected.format2_min_loader_version
    && __actual.weave_min_loader_version === expected.weave_min_loader_version
    && __actual.body_trailer_min_loader_version === expected.body_trailer_min_loader_version

}

async function __probe_node(node: string, expected: loader_contract_snapshot): Promise<boolean> {

  const __health_url_value = __health_url(node)
  if (!__health_url_value) return false

  try {
    const __response = await fetch(__health_url_value, {
      cache   : 'no-store',
      redirect: 'error',
      signal  : AbortSignal.timeout(__probe_timeout_ms),
    })
    if (!__response.ok) return false

    const __body = await __response.json() as auth_node_health
    return __body.healthy === true
      && __body.isdown !== true
      && __matches_loader_contract(__body.loader_contract, expected)
  } catch {
    return false
  }

}

function __cached_probe(node: string): Promise<boolean> {

  const __now      = Date.now()
  const __expected = loader_contract()
  const __contract = JSON.stringify(__expected)
  const __cached   = __probe_cache.get(node)
  if (__cached
    && __cached.contract === __contract
    && __now - __cached.at < __probe_cache_ms) return __cached.result

  const __result = __probe_node(node, __expected)
  __probe_cache.set(node, { at: __now, contract: __contract, result: __result })
  return __result

}

/**
 * @description classify configured auth nodes by health and exact loader-gate compatibility.
 * @param {readonly string[]} nodes - configured auth node base URLs
 * @param {readonly string[]} drained - manually drained auth node base URLs
 * @returns {Promise<auth_node_compatibility>}
 */
export async function inspect_auth_nodes(
  nodes  : readonly string[],
  drained: readonly string[] = [],
): Promise<auth_node_compatibility> {

  const __drained = new Set(drained)
  const __checks  = await Promise.all(nodes.map(async node => ({
    node,
    live: !__drained.has(node) && await __cached_probe(node),
  })))

  return {
    live       : __checks.filter(check => check.live).map(check => check.node),
    unavailable: __checks.filter(check => !check.live).map(check => check.node),
  }

}
