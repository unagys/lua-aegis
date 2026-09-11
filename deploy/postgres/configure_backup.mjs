#!/usr/bin/env node
// - Creates a dedicated encrypted PostgreSQL backup configuration. - \\

import { randomBytes }                      from 'node:crypto'
import { chmod, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'

const __config_dir = '/etc/lua-aegis'
const __env_path   = `${__config_dir}/postgres-backup.env`
const __key_path   = `${__config_dir}/postgres-backup.key`

function __parse_env(source) {

  const parsed = Object.create(null)
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const separator = trimmed.indexOf('=')
    if (separator < 1) continue
    const name = trimmed.slice(0, separator).trim()
    let value  = trimmed.slice(separator + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"'))
        || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    parsed[name] = value
  }
  return parsed

}

async function __write_private(path, value) {

  const temporary_path = `${path}.${process.pid}.tmp`
  await writeFile(temporary_path, value, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
  await chmod(temporary_path, 0o600)
  await rename(temporary_path, path)

}

async function main() {

  if (process.getuid?.() !== 0) throw new Error('configure_backup.mjs must run as root')

  const source_path = process.argv[2]
  if (!source_path?.startsWith('/srv/lua-aegis/')) {
    throw new Error('backup R2 source env must stay under /srv/lua-aegis')
  }
  const parsed   = __parse_env(await readFile(source_path, 'utf8'))
  const required = ['R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_ENDPOINT']
  const missing  = required.filter(name => !parsed[name])
  if (missing.length > 0) throw new Error(`backup R2 configuration is missing ${missing.join(', ')}`)

  const endpoint = new URL(parsed.R2_ENDPOINT)
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
    throw new Error('backup R2 endpoint must be a credential-free HTTPS URL')
  }

  await mkdir(__config_dir, { recursive: true, mode: 0o750 })
  await chmod(__config_dir, 0o750)
  await __write_private(__env_path, [
    `R2_BUCKET=${JSON.stringify(parsed.R2_BUCKET)}`,
    `R2_REGION=${JSON.stringify(parsed.R2_REGION || 'auto')}`,
    `R2_ACCESS_KEY_ID=${JSON.stringify(parsed.R2_ACCESS_KEY_ID)}`,
    `R2_SECRET_ACCESS_KEY=${JSON.stringify(parsed.R2_SECRET_ACCESS_KEY)}`,
    `R2_ENDPOINT=${JSON.stringify(endpoint.toString())}`,
    '',
  ].join('\n'))

  const key_exists = await stat(__key_path).then(() => true).catch(() => false)
  if (!key_exists) await __write_private(__key_path, `${randomBytes(64).toString('hex')}\n`)
  await chmod(__key_path, 0o600)
  console.log('[ - POSTGRES BACKUP - ] private backup credentials are configured')

}

const __previous_umask = process.umask(0o077)
main()
  .catch(error => {
    console.error(`[ - POSTGRES BACKUP - ] configuration failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    process.exitCode = 1
  })
  .finally(() => {
    process.umask(__previous_umask)
  })
