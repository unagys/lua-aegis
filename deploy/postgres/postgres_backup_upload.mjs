#!/usr/bin/env node
// - Uploads one encrypted PostgreSQL dump to the existing private R2 bucket. - \\

import { createHash }         from 'node:crypto'
import { createReadStream }   from 'node:fs'
import { realpath, stat }     from 'node:fs/promises'
import { createRequire }      from 'node:module'
import { basename, resolve, sep } from 'node:path'

const __backup_root = '/var/lib/lua-aegis-postgres-backups'
const __object_root = 'database-backups/v1'
const __app_root    = process.env.LUA_AEGIS_APP_ROOT || '/srv/lua-aegis/lua-aegis'
const __require     = createRequire(resolve(__app_root, 'package.json'))
const { HeadObjectCommand, PutObjectCommand, S3Client } = __require('@aws-sdk/client-s3')

async function __sha256(path) {

  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')

}

async function main() {

  const configured = ['R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_ENDPOINT']
  const missing    = configured.filter(name => !process.env[name])
  if (missing.length > 0) throw new Error(`missing ${missing.join(', ')}`)

  const backup_root = await realpath(__backup_root)
  const source      = await realpath(resolve(process.argv[2] ?? ''))
  if (!source.startsWith(`${backup_root}${sep}`) || !/\.dump\.gpg$/.test(source)) {
    throw new Error('encrypted backup path escaped its private root')
  }
  const source_stat = await stat(source)
  if (!source_stat.isFile() || source_stat.size < 1) throw new Error('encrypted backup is empty')

  const endpoint = new URL(process.env.R2_ENDPOINT)
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
    throw new Error('R2 endpoint must be a credential-free HTTPS URL')
  }

  const digest = await __sha256(source)
  const key    = `${__object_root}/${basename(source)}`
  const client = new S3Client({
    region         : process.env.R2_REGION || 'auto',
    endpoint       : endpoint.toString(),
    credentials    : {
      accessKeyId    : process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    },
    forcePathStyle : true,
  })

  await client.send(new PutObjectCommand({
    Bucket       : process.env.R2_BUCKET,
    Key          : key,
    Body         : createReadStream(source),
    ContentLength: source_stat.size,
    ContentType  : 'application/octet-stream',
    CacheControl : 'no-store',
    Metadata     : { sha256: digest, source: 'lua-aegis-postgresql' },
  }))

  const uploaded = await client.send(new HeadObjectCommand({
    Bucket: process.env.R2_BUCKET,
    Key   : key,
  }))
  if (uploaded.ContentLength !== source_stat.size || uploaded.Metadata?.sha256 !== digest) {
    throw new Error('R2 object verification failed')
  }
  console.log(`[ - POSTGRES BACKUP - ] off-host object verified: ${key}`)

}

main().catch(error => {
  console.error(`[ - POSTGRES BACKUP - ] upload failed: ${error instanceof Error ? error.message : 'unknown error'}`)
  process.exitCode = 1
})
