import { createCipheriv,
         createHash,
         createPublicKey,
         constants,
         publicEncrypt,
         randomBytes }                         from 'node:crypto'
import { chmod, writeFile }                    from 'node:fs/promises'
import { get_supabase }                        from '@core/database/supabase'
import { get_script_file }                     from '@core/storage/r2'

interface __script_export_row {
  id                   : string
  name                 : string
  version              : string
  status               : string
  file_path            : string | null
  wrapped_file_path    : string | null
  obfuscated_file_path : string | null
  updated_at           : string
}

function __required_env(name: string): string {

  const value = process.env[name]?.trim()
  if (!value) throw new Error(`Missing required environment value: ${name}`)
  return value

}

function __sha_prefix(value: string): string {

  return createHash('sha256').update(value).digest('hex').slice(0, 12)

}

async function __main(): Promise<void> {

  if (process.env.PRODUCTION_PANEL_PAYLOAD_EXPORT !== '1') {
    throw new Error('Set PRODUCTION_PANEL_PAYLOAD_EXPORT=1 to run this diagnostic')
  }

  const panel_id = __required_env('PANEL_ID')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(panel_id)) {
    throw new Error('PANEL_ID must be a UUID')
  }

  const public_key_pem = Buffer.from(__required_env('PAYLOAD_EXPORT_PUBLIC_KEY_B64'), 'base64').toString('utf8')
  const public_key     = createPublicKey(public_key_pem)
  const key_details    = public_key.asymmetricKeyDetails
  if (public_key.asymmetricKeyType !== 'rsa' || (key_details?.modulusLength ?? 0) < 3072) {
    throw new Error('Payload export requires an RSA public key of at least 3072 bits')
  }

  const db = get_supabase()
  const { data: panel, error: panel_error } = await db
    .from('bot_guild_panels')
    .select('project_uuid')
    .eq('id', panel_id)
    .maybeSingle()

  if (panel_error) throw panel_error
  const project_id = (panel as { project_uuid?: string | null } | null)?.project_uuid
  if (!project_id) throw new Error('Panel is not bound to a project')

  const { data: scripts, error: scripts_error } = await db
    .from('scripts')
    .select('id, name, version, status, file_path, wrapped_file_path, obfuscated_file_path, updated_at')
    .eq('project_id', project_id)
    .order('created_at', { ascending: true })

  if (scripts_error) throw scripts_error
  const rows = (scripts ?? []) as __script_export_row[]
  const script_ids = rows.map(row => row.id)
  const [sessions_result, activity_result, debug_result, receipts_result] = await Promise.all([
    db.from('sessions')
      .select('session_id, script_id, user_id, auth_kind, protocol_version, started, executions, created_at, expires_at, bound_executor, bound_hwid_hash, metadata')
      .eq('project_id', project_id)
      .order('created_at', { ascending: false })
      .limit(1000),
    db.from('activity')
      .select('id, script_id, user_id, kind, executor, created_at, metadata')
      .eq('project_id', project_id)
      .order('created_at', { ascending: false })
      .limit(1000),
    db.from('loader_debug_daily')
      .select('id, script_id, script_name, session_id, user_id, executor, day, load_s, loader_s, phases, created_at')
      .eq('project_id', project_id)
      .order('created_at', { ascending: false })
      .limit(1000),
    db.from('execution_receipts')
      .select('execution_key, script_id, user_id, reset_id, created_at')
      .eq('project_id', project_id)
      .order('created_at', { ascending: false })
      .limit(1000),
  ])
  if (sessions_result.error) throw sessions_result.error
  if (activity_result.error) throw activity_result.error
  if (debug_result.error) throw debug_result.error
  if (receipts_result.error) throw receipts_result.error

  const audit_result = script_ids.length > 0
    ? await db.from('audit_logs')
      .select('id, script_id, user_id, key_id, event, created_at, metadata')
      .in('script_id', script_ids)
      .order('created_at', { ascending: false })
      .limit(1000)
    : { data: [], error: null }
  if (audit_result.error) throw audit_result.error

  const payloads = await Promise.all(rows.map(async row => ({
    id                   : row.id,
    name                 : row.name,
    version              : row.version,
    status               : row.status,
    file_path            : row.file_path,
    wrapped_file_path    : row.wrapped_file_path,
    obfuscated_file_path : row.obfuscated_file_path,
    updated_at           : row.updated_at,
    source               : row.file_path         ? await get_script_file(row.file_path)         : null,
    wrapped_source       : row.wrapped_file_path ? await get_script_file(row.wrapped_file_path) : null,
  })))

  const plaintext = Buffer.from(JSON.stringify({
    exported_at: new Date().toISOString(),
    panel_id,
    project_id,
    scripts: payloads,
    runtime: {
      sessions : sessions_result.data ?? [],
      activity : activity_result.data ?? [],
      audit    : audit_result.data    ?? [],
      debug    : debug_result.data    ?? [],
      receipts : receipts_result.data ?? [],
    },
  }))
  const content_key   = randomBytes(32)
  const iv            = randomBytes(12)
  const cipher        = createCipheriv('aes-256-gcm', content_key, iv)
  const ciphertext    = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const tag           = cipher.getAuthTag()
  const encrypted_key = publicEncrypt({
    key       : public_key,
    padding   : constants.RSA_PKCS1_OAEP_PADDING,
    oaepHash  : 'sha256',
  }, content_key)
  const output_path = __required_env('PAYLOAD_EXPORT_PATH')
  await writeFile(output_path, JSON.stringify({
    version      : 1,
    algorithm    : 'rsa-oaep-sha256+aes-256-gcm',
    encrypted_key: encrypted_key.toString('base64'),
    iv           : iv.toString('base64'),
    tag          : tag.toString('base64'),
    ciphertext   : ciphertext.toString('base64'),
  }))
  await chmod(output_path, 0o600)

  console.log(`[ - PANEL_PAYLOAD_EXPORT - ] ${JSON.stringify({
    panel_sha256_prefix  : __sha_prefix(panel_id),
    project_sha256_prefix: __sha_prefix(project_id),
    scripts              : rows.length,
    sessions             : sessions_result.data?.length ?? 0,
    activity             : activity_result.data?.length ?? 0,
    audit                : audit_result.data?.length    ?? 0,
    debug                : debug_result.data?.length    ?? 0,
    receipts             : receipts_result.data?.length ?? 0,
    source_bytes         : payloads.reduce((sum, row) => sum
      + Buffer.byteLength(row.source         ?? '', 'utf8')
      + Buffer.byteLength(row.wrapped_source ?? '', 'utf8'), 0),
  })}`)

}

void __main().catch(error => {
  const code = typeof error?.code === 'string' ? error.code.replace(/[^A-Z0-9_-]/gi, '') : 'UNKNOWN'
  console.error(`[ - PANEL_PAYLOAD_EXPORT - ] failed (${code})`)
  process.exitCode = 1
})
