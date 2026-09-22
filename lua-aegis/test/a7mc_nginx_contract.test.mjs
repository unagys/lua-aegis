import assert          from 'node:assert/strict'
import test            from 'node:test'
import * as child_proc from 'node:child_process'
import * as events     from 'node:events'
import * as fs         from 'node:fs/promises'
import * as http       from 'node:http'
import * as https      from 'node:https'
import * as os         from 'node:os'
import * as path       from 'node:path'
import * as timers     from 'node:timers/promises'

const __nginx_bin     = process.env.A7MC_NGINX_BIN || 'nginx'
const __session_id    = '22222222-2222-4222-8222-222222222222'
const __script_id     = '11111111-1111-4111-8111-111111111111'
const __cache_headers = ['cache-control', 'cdn-cache-control', 'cloudflare-cdn-cache-control']
const __cors_headers  = [
  'access-control-allow-origin', 'access-control-allow-credentials', 'access-control-allow-headers',
  'access-control-allow-methods', 'access-control-expose-headers', 'access-control-max-age',
]
const __request_body  = 'fixture-auth-request'
const __response_body = 'fixture-signed-envelope'
const __headers       = {
  Host             : 'ext.luaegis.net',
  Accept           : 'text/plain',
  'Content-Type'   : 'text/plain; charset=utf-8',
  'X-A7MC-Protocol': 'a7mc-desktop/1',
}

async function listen(server) {

  server.listen(0, '127.0.0.1')
  await events.once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return address.port

}

async function close(server) {

  if (!server.listening) return
  server.closeAllConnections()
  await new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve())
  })

}

async function request(
  port,
  pathname,
  certificate,
  overrides = {},
  method = 'POST',
) {

  return new Promise((resolve, reject) => {
    const transport = certificate ? https : http
    const outgoing  = transport.request({
      hostname  : '127.0.0.1',
      port,
      path      : pathname,
      method,
      headers   : { ...__headers, ...overrides },
      ca        : certificate,
      servername: 'ext.luaegis.net',
      agent     : false,
    }, incoming => {
      const chunks = []
      incoming.on('data', chunk => chunks.push(Buffer.from(chunk)))
      incoming.on('error', reject)
      incoming.on('end', () => resolve({
        status     : incoming.statusCode,
        body       : Buffer.concat(chunks).toString('utf8'),
        raw_headers: incoming.rawHeaders,
      }))
    })
    outgoing.on('error', reject)
    outgoing.setTimeout(2_000, () => outgoing.destroy(new Error('fixture request timed out')))
    outgoing.end(__request_body)
  })

}

function header_values(response, name) {

  const values = []
  for (let index = 0; index < response.raw_headers.length; index += 2) {
    if (response.raw_headers[index].toLowerCase() === name) values.push(response.raw_headers[index + 1])
  }
  return values

}

function assert_cache_headers(response) {

  for (const name of __cache_headers) assert.deepEqual(header_values(response, name), ['no-store'], name)

}

test('A7MC Nginx owns exactly one no-store header across proxy and rejection responses', { timeout: 30_000 }, async context => {

  const version = child_proc.spawnSync(__nginx_bin, ['-v'], { encoding: 'utf8' })
  if (version.error && 'code' in version.error && version.error.code === 'ENOENT'
      && process.env.A7MC_NGINX_REQUIRED !== '1') {
    context.skip('Nginx is unavailable; set A7MC_NGINX_REQUIRED=1 to enforce this integration gate')
    return
  }
  assert.equal(version.status, 0, version.error?.message || version.stderr)

  const root          = await fs.mkdtemp(path.join(os.tmpdir(), 'a7mc-nginx-test-'))
  const plain_socket  = http.createServer()
  const tls_socket    = http.createServer()
  let upstream_status = 200
  let upstream_cache  = ['no-store']
  const requests = []
  const upstream = http.createServer((incoming, outgoing) => {
    const chunks = []
    incoming.on('data', chunk => chunks.push(Buffer.from(chunk)))
    incoming.on('end', () => {
      requests.push({ url: incoming.url, body: Buffer.concat(chunks).toString('utf8'), headers: incoming.headers })
      outgoing.statusCode = upstream_status
      outgoing.setHeader('Content-Type', incoming.url === '/api/v9/update/download' ? 'application/octet-stream' : 'text/plain; charset=utf-8')
      outgoing.setHeader('Pragma', 'no-cache')
      outgoing.setHeader('X-A7MC-Protocol', 'a7mc-desktop/1')
      for (const name of __cors_headers) outgoing.setHeader(name, '*')
      if (upstream_cache.length) {
        for (const name of __cache_headers) outgoing.setHeader(name, upstream_cache)
      }
      outgoing.end(__response_body)
    })
  })
  let nginx
  let stopped
  let nginx_error = ''

  try {
    const plain_port    = await listen(plain_socket)
    const tls_port      = await listen(tls_socket)
    const upstream_port = await listen(upstream)
    const cert_path     = path.join(root, 'fixture.pem')
    const key_path      = path.join(root, 'fixture.key')
    const certificate_result = child_proc.spawnSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=ext.luaegis.net', '-addext', 'subjectAltName=DNS:ext.luaegis.net',
      '-keyout', key_path, '-out', cert_path,
    ], { encoding: 'utf8' })
    assert.equal(certificate_result.status, 0, certificate_result.error?.message || certificate_result.stderr)
    const certificate = await fs.readFile(cert_path)
    const template    = await fs.readFile(new URL('../../deploy/nginx/ext.luaegis.net.conf.template', import.meta.url), 'utf8')

    // - Only replace deployment plumbing; keep the actual gates, locations, and headers. - \\
    const rendered = template
      .replace('listen 80;', `listen 127.0.0.1:${plain_port};`)
      .replace('listen [::]:80;', '')
      .replace('listen 443 ssl http2;', `listen 127.0.0.1:${tls_port} ssl http2;`)
      .replace('listen [::]:443 ssl http2;', '')
      .replace('/etc/lua-aegis/tls/ext.luaegis.net.origin.pem', cert_path)
      .replace('/etc/lua-aegis/tls/ext.luaegis.net.origin.key', key_path)
      .replace(/include \/etc\/nginx\/snippets\/cloudflare-(?:only|real-ip)\.conf;/g, '')
      .replaceAll('include /etc/nginx/proxy_params;', '')
      .replaceAll('access_log /var/log/nginx/ext.luaegis.net.access.log a7mc_ext;', 'access_log off;')
      .replaceAll('error_log  /var/log/nginx/ext.luaegis.net.error.log warn;', 'error_log stderr warn;')
      .replaceAll('http://127.0.0.1:3002', `http://127.0.0.1:${upstream_port}`)
    assert.deepEqual([...rendered.matchAll(/^\s*listen ([^;]+);/gm)].map(match => match[1]), [
      `127.0.0.1:${plain_port}`, `127.0.0.1:${tls_port} ssl http2`,
    ])
    assert.deepEqual([...rendered.matchAll(/^\s*proxy_pass ([^;]+);/gm)].map(match => match[1]), [
      `http://127.0.0.1:${upstream_port}`, `http://127.0.0.1:${upstream_port}`, `http://127.0.0.1:${upstream_port}`,
      `http://127.0.0.1:${upstream_port}`, `http://127.0.0.1:${upstream_port}`,
    ])
    assert.doesNotMatch(rendered, /\/etc\/|\/var\/log\//)
    const config_path = path.join(root, 'nginx.conf')
    const broker = (await fs.readFile(new URL('../../deploy/nginx/a7mc-release-broker.location.conf.template', import.meta.url), 'utf8'))
      .replaceAll('http://127.0.0.1:3002', `http://127.0.0.1:${upstream_port}`)
    await fs.writeFile(config_path, `
      pid "${path.join(root, 'nginx.pid')}";
      error_log stderr warn;
      events {}
      http {
        client_body_temp_path "${path.join(root, 'client_body')}";
        proxy_temp_path "${path.join(root, 'proxy')}";
        ${rendered}
        limit_req_zone $binary_remote_addr zone=a7mc_release:10m rate=30r/m;
        server {
          listen 127.0.0.1:${tls_port} ssl http2;
          server_name api.luaegis.net;
          ssl_certificate "${cert_path}";
          ssl_certificate_key "${key_path}";
          access_log off;
          ${broker}
          location / { return 404; }
        }
      }
    `)
    const nginx_args = ['-e', 'stderr', '-p', `${root}/`, '-c', config_path]
    const checked    = child_proc.spawnSync(__nginx_bin, [...nginx_args, '-t'], { encoding: 'utf8' })
    assert.equal(checked.status, 0, checked.error?.message || checked.stderr)
    await close(plain_socket)
    await close(tls_socket)
    nginx = child_proc.spawn(__nginx_bin, [...nginx_args, '-g', 'daemon off; master_process off;'])
    stopped = events.once(nginx, 'close')
    nginx.stderr?.on('data', chunk => { nginx_error += String(chunk) })

    let ready = false
    for (let attempt = 0; attempt < 50; attempt++) {
      assert.equal(nginx.exitCode, null, nginx_error)
      try {
        await request(plain_port, '/')
        ready = true
        break
      } catch {
        await timers.setTimeout(50)
      }
    }
    assert.ok(ready, `Nginx did not start: ${nginx_error}`)

    await context.test('private release broker reaches the configured auth service with fixed proxy identity', async () => {
      const headers = { Host: 'api.luaegis.net', Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer fixture.jwt.value' }
      for (const op of ['reserve', 'upload', 'finalize']) {
        const response = await request(tls_port, `/api/internal/a7mc/update/${op}`, certificate, { ...headers, 'X-Forwarded-Host': 'attacker.invalid', 'X-Forwarded-Proto': 'http' })
        assert.equal(response.status, 200)
        assert_cache_headers(response)
        assert.equal(requests.at(-1).headers.host, 'api.luaegis.net')
        assert.equal(requests.at(-1).headers['x-forwarded-host'], 'api.luaegis.net')
        assert.equal(requests.at(-1).headers['x-forwarded-proto'], 'https')
        assert.equal(requests.at(-1).headers.authorization, headers.Authorization)
      }
      for (const invalid of [{ Origin: 'https://example.invalid' }, { Cookie: 'session=fixture' }, { Authorization: '' }, { Accept: '*/*' }, { 'Content-Encoding': 'gzip' }]) {
        const before = requests.length
        const response = await request(tls_port, '/api/internal/a7mc/update/reserve', certificate, { ...headers, ...invalid })
        assert.equal(response.status, 404)
        assert.equal(requests.length, before)
        assert_cache_headers(response)
      }
    })

    const routes = ['/api/v9/auth/init', `/api/v9/auth/start/${__script_id}`, '/api/v9/heartbeat', '/api/v9/update/resolve', '/api/v9/update/ticket', '/api/v9/update/download', '/api/v9/update/telemetry']
    for (const route of routes) {
      for (const status of [200, 400, 401, 403, 409, 429, 500, 503]) {
        await context.test(`${route} upstream ${status}`, async () => {
          upstream_status = status
          upstream_cache  = status === 503 ? [] : status === 200 ? ['no-store'] : ['public, max-age=60', 'no-store']
          const session   = route === '/api/v9/heartbeat' || route.includes('/update/') ? { 'X-A7MC-Session': __session_id, ...(route.endsWith('/download') ? { Accept:'application/octet-stream' } : {}) } : {}
          const response  = await request(tls_port, route, certificate, session)
          assert.equal(response.status, status)
          assert.equal(response.body, __response_body)
          assert_cache_headers(response)
          assert.deepEqual(header_values(response, 'content-type'), [route.endsWith('/download') ? 'application/octet-stream' : 'text/plain; charset=utf-8'])
          assert.deepEqual(header_values(response, 'pragma'), ['no-cache'])
          assert.deepEqual(header_values(response, 'x-a7mc-protocol'), ['a7mc-desktop/1'])
          for (const name of __cors_headers) assert.deepEqual(header_values(response, name), [], name)
          assert.equal(requests.at(-1)?.url, route)
          assert.equal(requests.at(-1)?.body, __request_body)
          assert.equal(requests.at(-1)?.headers['x-a7mc-session'], route === '/api/v9/heartbeat' || route.includes('/update/') ? __session_id : undefined)
        })
      }
    }

    await context.test('bootstrapper control media type passes without admitting binary on control routes', async () => {
      upstream_status = 200
      const response = await request(tls_port, '/api/v9/update/resolve', certificate,
        { 'X-A7MC-Session': __session_id, Accept: 'text/plain; charset=utf-8' })
      assert.equal(response.status, 200)
      assert_cache_headers(response)
    })

    await context.test('proxy rejections stay empty, uncacheable, and never reach upstream', async () => {
      const previous_requests = requests.length
      const rejected = [
        await request(plain_port, '/api/v9/auth/init'),
        await request(tls_port, '/api/v9/auth/init', certificate, { 'X-A7MC-Protocol': '' }),
        await request(tls_port, '/api/v9/auth/init?unexpected=1', certificate),
        await request(tls_port, '/api/v9/auth/init', certificate, { Origin: 'https://example.invalid' }),
        await request(tls_port, '/api/v9/auth/init', certificate, { Host: 'example.invalid' }),
        await request(tls_port, '/api/v9/auth/init', certificate, { Accept: 'application/json' }),
        await request(tls_port, '/api/v9/auth/init', certificate, { 'Content-Type': 'application/json' }),
        await request(tls_port, '/api/v9/auth/init', certificate, { 'X-A7MC-Session': __session_id }),
        await request(tls_port, '/api/v9/heartbeat', certificate),
        await request(tls_port, '/api/v9/heartbeat', certificate, { 'X-A7MC-Session': `${__session_id},${__session_id}` }),
        await request(tls_port, '/api/v9/heartbeat', certificate, { 'X-A7MC-Session': __session_id, Authorization: 'fixture' }),
        await request(tls_port, '/api/v9/auth/start/invalid', certificate),
        await request(tls_port, `/api/v9/auth/start/${__script_id}`, certificate, { Authorization: 'fixture' }),
        await request(tls_port, '/api/v9/update/resolve', certificate),
        await request(tls_port, '/api/v9/update/resolve', certificate, { 'X-A7MC-Session': __session_id, Accept:'application/octet-stream' }),
        await request(tls_port, '/api/v9/update/download', certificate, { 'X-A7MC-Session': __session_id }),
        await request(tls_port, '/api/v9/update/ticket', certificate, { 'X-A7MC-Session': __session_id, Cookie:'unexpected=1' }),
        await request(tls_port, '/api/v9/update/ticket', certificate, { 'X-A7MC-Session': __session_id, Authorization:'unexpected' }),
        await request(tls_port, '/api/v9/update/ticket', certificate, { 'X-A7MC-Session': __session_id, 'Content-Encoding':'gzip' }),
        await request(tls_port, '/api/v9/auth/init', certificate, {}, 'GET'),
      ]
      rejected.forEach((response, index) => {
        assert.equal(response.status, index === rejected.length - 1 ? 405 : 404)
        assert.equal(response.body, '')
        assert_cache_headers(response)
      })
      assert.equal(requests.length, previous_requests)
    })

    await context.test('upstream unavailable still receives exactly one no-store header', async () => {
      await close(upstream)
      const response = await request(tls_port, '/api/v9/auth/init', certificate)
      assert.equal(response.status, 502)
      assert_cache_headers(response)
    })
  } finally {
    if (nginx && nginx.exitCode === null && nginx.signalCode === null) nginx.kill('SIGTERM')
    if (stopped) await stopped
    await close(plain_socket)
    await close(tls_socket)
    await close(upstream)
    await fs.rm(root, { recursive: true, force: true })
  }

})
