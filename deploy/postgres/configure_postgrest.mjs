#!/usr/bin/env node
// - Generates private PostgREST credentials without printing secret material. - \\

import { createHmac, randomBytes } from 'node:crypto'
import { chmod, lstat, mkdir, rename, writeFile } from 'node:fs/promises'

const __config_dir = '/etc/lua-aegis'
const __env_path   = `${__config_dir}/postgrest.env`
const __anon_path  = `${__config_dir}/database-anon.jwt`
const __token_path = `${__config_dir}/database-service.jwt`
const __app_url_path = `${__config_dir}/database-app.url`
const __credential_paths = [__env_path, __anon_path, __token_path, __app_url_path]

function __base64url(value) {

  return Buffer.from(value).toString('base64url')

}

function __sign_token(secret, role) {

  const header    = __base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload   = __base64url(JSON.stringify({ iss: 'lua-aegis-local', role }))
  const signature = createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url')
  return `${header}.${payload}.${signature}`

}

async function __write_private(path, value) {

  const temporary_path = `${path}.${process.pid}.tmp`
  await writeFile(temporary_path, value, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
  await chmod(temporary_path, 0o600)
  await rename(temporary_path, path)

}

async function __private_file_state(path) {

  try {
    return await lstat(path)
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }

}

async function main() {

  if (process.getuid?.() !== 0) throw new Error('configure_postgrest.mjs must run as root')

  const credential_stats = await Promise.all(__credential_paths.map(__private_file_state))
  const existing_count   = credential_stats.filter(Boolean).length
  if (existing_count === __credential_paths.length) {
    for (const credential_stat of credential_stats) {
      if (!credential_stat?.isFile() || (credential_stat.mode & 0o077) !== 0) {
        throw new Error('existing PostgREST credentials are not private regular files')
      }
    }
    console.log('[ - POSTGREST - ] existing private runtime credentials preserved')
    return
  }
  if (existing_count > 0) {
    throw new Error('partial PostgREST credential set found; refusing unsafe regeneration')
  }

  const database_password = randomBytes(32).toString('hex')
  const application_password = randomBytes(32).toString('hex')
  const jwt_secret        = randomBytes(64).toString('hex')
  const anon_token        = __sign_token(jwt_secret, 'anon')
  const service_token     = __sign_token(jwt_secret, 'service_role')

  await mkdir(__config_dir, { recursive: true, mode: 0o750 })
  await chmod(__config_dir, 0o750)
  await __write_private(__env_path, [
    `PGRST_DB_URI=postgresql://authenticator:${database_password}@127.0.0.1:5432/lua_aegis`,
    'PGRST_DB_SCHEMAS=public',
    'PGRST_DB_EXTRA_SEARCH_PATH=extensions',
    'PGRST_DB_ANON_ROLE=anon',
    `PGRST_JWT_SECRET=${jwt_secret}`,
    'PGRST_SERVER_HOST=127.0.0.1',
    'PGRST_SERVER_PORT=3010',
    'PGRST_DB_POOL=20',
    'PGRST_DB_POOL_ACQUISITION_TIMEOUT=10',
    'PGRST_DB_MAX_ROWS=1000',
    'PGRST_LOG_LEVEL=warn',
    '',
  ].join('\n'))
  await __write_private(__anon_path, `${anon_token}\n`)
  await __write_private(__token_path, `${service_token}\n`)
  await __write_private(
    __app_url_path,
    `postgresql://app_database:${application_password}@127.0.0.1:5432/lua_aegis\n`,
  )
  console.log(`[ - POSTGREST - ] wrote private runtime credentials under ${__config_dir}`)

}

const __previous_umask = process.umask(0o077)
main()
  .catch(error => {
    console.error(`[ - POSTGREST - ] configuration failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    process.exitCode = 1
  })
  .finally(() => {
    process.umask(__previous_umask)
  })
