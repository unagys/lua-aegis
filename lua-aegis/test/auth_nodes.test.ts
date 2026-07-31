import assert                 from 'node:assert/strict'
import test                   from 'node:test'
import { inspect_auth_nodes } from '@core/loader/auth_nodes'
import { loader_contract }    from '@core/loader/loader_version'

function health_response(contract: unknown, healthy = true): Response {

  return Response.json({
    healthy,
    isdown         : false,
    loader_contract: contract,
  })

}

test('auth node inspection keeps only healthy nodes with the exact loader contract', async () => {
  const original_fetch = globalThis.fetch
  const expected       = loader_contract()

  globalThis.fetch = async input => {
    const url = String(input)
    if (url.includes('sg11-auth')) return health_response(expected)
    if (url.includes('us11-auth')) return health_response({ ...expected, format2_min_loader_version: 1 })
    return health_response(undefined)
  }

  try {
    const result = await inspect_auth_nodes([
      'https://sg11-auth.luaegis.net',
      'https://us11-auth.luaegis.net',
      'https://eu11-auth.luaegis.net',
    ])

    assert.deepEqual(result.live, ['https://sg11-auth.luaegis.net'])
    assert.deepEqual(result.unavailable, [
      'https://us11-auth.luaegis.net',
      'https://eu11-auth.luaegis.net',
    ])
  } finally {
    globalThis.fetch = original_fetch
  }
})

test('auth node inspection never probes drained, non-allowlisted, or invalid-scheme nodes', async () => {
  const original_fetch = globalThis.fetch
  const original_env   = process.env.NODE_ENV
  let probes           = 0

  Object.defineProperty(process.env, 'NODE_ENV', {
    configurable: true,
    enumerable  : true,
    value       : 'production',
    writable    : true,
  })
  globalThis.fetch = async () => {
    probes += 1
    return health_response(loader_contract())
  }

  try {
    const result = await inspect_auth_nodes([
      'https://us12-auth.luaegis.net',
      'https://attacker.example',
      'file:///etc/passwd',
    ], ['https://us12-auth.luaegis.net'])

    assert.deepEqual(result.live, [])
    assert.deepEqual(result.unavailable, [
      'https://us12-auth.luaegis.net',
      'https://attacker.example',
      'file:///etc/passwd',
    ])
    assert.equal(probes, 0)
  } finally {
    if (original_env === undefined) Reflect.deleteProperty(process.env, 'NODE_ENV')
    else Object.defineProperty(process.env, 'NODE_ENV', {
      configurable: true,
      enumerable  : true,
      value       : original_env,
      writable    : true,
    })
    globalThis.fetch = original_fetch
  }
})
