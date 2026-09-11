#!/usr/bin/env node
// - Atomically points approved production env files at the private database runtime. - \\

import { createHash } from 'node:crypto'
import { chmod, chown, lstat, mkdir, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, resolve, sep } from 'node:path'

const __config_dir    = '/etc/lua-aegis'
const __backup_root   = `${__config_dir}/cutover-backups`
const __anon_token    = `${__config_dir}/database-anon.jwt`
const __service_token = `${__config_dir}/database-service.jwt`
const __app_url       = `${__config_dir}/database-app.url`
const __allowed_roots = ['/srv/lua-aegis', '/srv/releases', '/var/www/lua-aegis-ext']
const __database_keys = new Set([
  'DATABASE_REST_URL',
  'DATABASE_SERVICE_ROLE_KEY',
  'DATABASE_URL',
  'NEXT_PUBLIC_SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_DB_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
])

function __allowed_path(path) {

  return __allowed_roots.some(root => path.startsWith(`${root}${sep}`))

}

function __replace_database_values(source, values) {

  const retained = source.split(/\r?\n/).filter(line => {
    const match = line.match(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/)
    return !match || !__database_keys.has(match[1])
  })
  while (retained.at(-1) === '') retained.pop()
  retained.push('')
  for (const [name, value] of Object.entries(values)) {
    retained.push(`${name}=${JSON.stringify(value)}`)
  }
  retained.push('')
  return retained.join('\n')

}

async function __write_private(path, value, owner, mode = 0o600) {

  const temporary_path = `${path}.${process.pid}.tmp`
  await writeFile(temporary_path, value, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
  await chmod(temporary_path, mode)
  await chown(temporary_path, owner.uid, owner.gid)
  await rename(temporary_path, path)

}

async function main() {

  if (process.getuid?.() !== 0) throw new Error('cutover_env.mjs must run as root')
  if (process.argv.length < 3) throw new Error('at least one production env path is required')
  if (process.env.LUA_AEGIS_CUTOVER_WRITERS_STOPPED !== '1') {
    throw new Error('cutover requires every source database writer to be stopped and acknowledged')
  }

  const anon_token    = (await readFile(__anon_token, 'utf8')).trim()
  const service_token = (await readFile(__service_token, 'utf8')).trim()
  const app_url       = (await readFile(__app_url, 'utf8')).trim()
  const parsed_app    = new URL(app_url)
  if (anon_token.split('.').length !== 3 || anon_token.length < 64
      || service_token.split('.').length !== 3 || service_token.length < 64) {
    throw new Error('local database tokens are invalid')
  }
  if (parsed_app.protocol !== 'postgresql:'
      || parsed_app.hostname !== '127.0.0.1'
      || parsed_app.pathname !== '/lua_aegis'
      || parsed_app.username !== 'app_database'
      || parsed_app.search
      || parsed_app.hash) {
    throw new Error('local application database URL is invalid')
  }

  const values = {
    DATABASE_REST_URL        : 'http://127.0.0.1:3009',
    DATABASE_SERVICE_ROLE_KEY: service_token,
    DATABASE_URL             : app_url,
    NEXT_PUBLIC_SUPABASE_URL : 'http://127.0.0.1:3009',
    SUPABASE_ANON_KEY        : anon_token,
    SUPABASE_DB_URL          : app_url,
    SUPABASE_SERVICE_ROLE_KEY: service_token,
  }
  const targets = []
  const seen    = new Set()
  for (const input of process.argv.slice(2)) {
    const target = resolve(input)
    if (!__allowed_path(target) || basename(target) !== '.env') {
      throw new Error(`env target is outside the approved production roots: ${target}`)
    }

    const parent      = await realpath(dirname(target))
    const target_path = resolve(parent, '.env')
    if (target_path !== target || !__allowed_path(target_path)) {
      throw new Error(`env target resolved outside its approved root: ${target}`)
    }
    if (seen.has(target_path)) throw new Error(`env target is duplicated: ${target}`)
    seen.add(target_path)
    const target_stat = await lstat(target_path).catch(() => null)
    if (target_stat?.isSymbolicLink()) throw new Error(`env target cannot be a symlink: ${target}`)
    if (target_stat && !target_stat.isFile()) throw new Error(`env target is not a file: ${target}`)

    const parent_stat = await stat(parent)
    const owner       = target_stat
      ? { uid: target_stat.uid, gid: target_stat.gid }
      : { uid: parent_stat.uid, gid: parent_stat.gid }
    const source      = target_stat ? await readFile(target_path, 'utf8') : ''
    const backup_name = `${createHash('sha256').update(target_path).digest('hex').slice(0, 16)}.env`
    targets.push({
      path       : target_path,
      existed    : Boolean(target_stat),
      backup_name: target_stat ? backup_name : null,
      mode       : target_stat ? target_stat.mode & 0o777 : 0o600,
      owner,
      source,
    })
  }

  const timestamp  = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23)
  const backup_dir = resolve(__backup_root, `cutover_${timestamp}`)
  if (!backup_dir.startsWith(`${__backup_root}${sep}`)) throw new Error('cutover backup path escaped')
  await mkdir(__backup_root, { recursive: true, mode: 0o700 })
  await chmod(__backup_root, 0o700)
  await mkdir(backup_dir, { recursive: false, mode: 0o700 })
  await chmod(backup_dir, 0o700)

  for (const target of targets) {
    if (target.existed) {
      await writeFile(resolve(backup_dir, target.backup_name), target.source, {
        encoding: 'utf8',
        flag    : 'wx',
        mode    : 0o600,
      })
    }
  }

  const records = targets.map(target => ({
    path       : target.path,
    existed    : target.existed,
    backup_name: target.backup_name,
    mode       : target.mode,
    uid        : target.owner.uid,
    gid        : target.owner.gid,
  }))
  await writeFile(resolve(backup_dir, 'mapping.json'), JSON.stringify(records, null, 2), {
    encoding: 'utf8',
    flag    : 'wx',
    mode    : 0o600,
  })

  const changed = []
  try {
    for (const target of targets) {
      await __write_private(
        target.path,
        __replace_database_values(target.source, values),
        target.owner,
      )
      changed.push(target)
    }
  } catch (error) {
    for (const target of changed.reverse()) {
      if (target.existed) {
        await __write_private(target.path, target.source, target.owner, target.mode).catch(() => {})
      } else {
        await unlink(target.path).catch(() => {})
      }
    }
    throw error
  }
  console.log(`[ - DATABASE CUTOVER - ] updated ${records.length} env files; rollback copy: ${backup_dir}`)

}

const __previous_umask = process.umask(0o077)
main()
  .catch(error => {
    console.error(`[ - DATABASE CUTOVER - ] failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    process.exitCode = 1
  })
  .finally(() => {
    process.umask(__previous_umask)
  })
