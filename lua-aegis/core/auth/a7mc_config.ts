import type { NextRequest } from 'next/server'

const __uuid_pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const __fixture_id   = '11111111-1111-4111-8111-111111111111'

function parse_scripts(value: string | undefined): ReadonlySet<string> {

  if (!value) throw new Error('missing A7MC_SCRIPT_ALLOWLIST')
  const __scripts = value.split(',')
  if (__scripts.length === 0 || __scripts.length > 32) throw new Error('invalid A7MC script allowlist')
  const __unique = new Set<string>()
  for (const __script of __scripts) {
    if (!__uuid_pattern.test(__script) || __unique.has(__script)) {
      throw new Error('invalid A7MC script allowlist')
    }
    if (process.env.NODE_ENV === 'production' && __script === __fixture_id) {
      throw new Error('fixture A7MC script is forbidden in production')
    }
    __unique.add(__script)
  }
  return __unique

}

export interface a7mc_config {
  host    : 'ext.luaegis.net'
  protocol: 'a7mc-desktop/1'
  scripts : ReadonlySet<string>
}

/**
 * @description load the fixed external transport identity and dedicated script allowlist.
 * @returns {a7mc_config} validated immutable runtime config
 */
export function a7mc_get_config(): a7mc_config {

  if (process.env.A7MC_EXTERNAL_AUTH_ENABLED !== '1') throw new Error('A7MC external auth is disabled')
  return {
    host    : 'ext.luaegis.net',
    protocol: 'a7mc-desktop/1',
    scripts : parse_scripts(process.env.A7MC_SCRIPT_ALLOWLIST),
  }

}

/**
 * @description require one script to be present in the dedicated external allowlist.
 * @param {string} script_id canonical script UUID
 * @param {a7mc_config} [config] injected validated config
 * @returns {boolean} allowlist decision
 */
export function a7mc_script_allowed(script_id: string, config = a7mc_get_config()): boolean {

  return config.scripts.has(script_id)

}

/**
 * @description identify the exact host and protocol branch without accepting aliases or fallback hosts.
 * @param {NextRequest} req candidate request
 * @returns {boolean} true only for the isolated A7MC transport
 */
export function a7mc_request_allowed(req: NextRequest): boolean {

  return process.env.A7MC_EXTERNAL_AUTH_ENABLED === '1'
    && req.method === 'POST'
    && req.headers.get('host') === 'ext.luaegis.net'
    && req.headers.get('x-a7mc-protocol') === 'a7mc-desktop/1'

}
