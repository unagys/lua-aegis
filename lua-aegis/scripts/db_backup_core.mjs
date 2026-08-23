import { createHash } from 'node:crypto'

const __identifier_pattern = /^[a-z_][a-z0-9_]*$/
const __primary_marker     = '<pk/>'

/**
 * @typedef {{format_version: number, source: string, project_ref: string, source_url_sha256: string, consistency: string, transaction_snapshot: boolean, started_at: string, completed_at: string, page_size: number, schema_sha256: string, relation_count: number, row_count: number, relations: object[]}} BackupManifest
 */

function assert_identifier(value, label) {

  if (typeof value !== 'string' || !__identifier_pattern.test(value)) {
    throw new Error(`${label} is not a safe PostgreSQL identifier`)
  }

}

function canonical_value(value) {

  if (value === null) return null
  if (Array.isArray(value)) return value.map(canonical_value)
  if (typeof value === 'object') {
    const result = Object.create(null)
    for (const key of Object.keys(value).sort()) result[key] = canonical_value(value[key])
    return result
  }
  return value

}

function assert_json_value(value, relation_name, column_name) {

  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`${relation_name}.${column_name} contains a non-finite number`)
    }
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) assert_json_value(item, relation_name, column_name)
    return
  }
  if (typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      assert_json_value(item, relation_name, `${column_name}.${key}`)
    }
    return
  }
  throw new Error(`${relation_name}.${column_name} contains a non-JSON value`)

}

/**
 * @description Serializes a value with stable object-key ordering.
 * @param {unknown} value Value to serialize.
 * @returns {string} Canonical JSON text.
 */
export function canonical_json(value) {

  return JSON.stringify(canonical_value(value))

}

/**
 * @description Builds deterministic relation specifications from a PostgREST OpenAPI document.
 * @param {unknown} document Authenticated PostgREST OpenAPI document.
 * @param {Record<string, string[]>} fallback_order_by Explicit stable orders for legacy relations without primary keys.
 * @returns {Array<{name: string, columns: string[], primary_key: string[], order_by: string[], bigint_columns: string[], cutoff_column: string | null, has_unique_identity: boolean}>} Sorted relation specifications.
 */
export function relation_specs_from_openapi(document, fallback_order_by = {}) {

  if (!document || typeof document !== 'object') throw new Error('PostgREST OpenAPI document is invalid')

  const definitions = document.definitions
  const paths       = document.paths
  if (!definitions || typeof definitions !== 'object' || !paths || typeof paths !== 'object') {
    throw new Error('PostgREST OpenAPI document is missing relation metadata')
  }

  const specs = []
  for (const [relation_name, definition] of Object.entries(definitions)) {
    if (!paths[`/${relation_name}`]?.get) continue
    assert_identifier(relation_name, 'relation name')
    if (!definition || typeof definition !== 'object') {
      throw new Error(`${relation_name} has invalid OpenAPI metadata`)
    }

    const properties = definition.properties
    if (!properties || typeof properties !== 'object') {
      throw new Error(`${relation_name} has no discoverable columns`)
    }

    const columns = Object.keys(properties)
    for (const column_name of columns) assert_identifier(column_name, `${relation_name} column`)

    const primary_key = columns.filter(column_name => {
      const description = properties[column_name]?.description
      return typeof description === 'string' && description.includes(__primary_marker)
    })
    const fallback = Object.hasOwn(fallback_order_by, relation_name)
      ? fallback_order_by[relation_name]
      : []
    for (const column_name of fallback) {
      assert_identifier(column_name, `${relation_name} fallback column`)
      if (!Object.hasOwn(properties, column_name)) {
        throw new Error(`${relation_name} fallback column ${column_name} is missing`)
      }
    }

    const order_by = primary_key.length > 0 ? primary_key : fallback
    if (order_by.length === 0) {
      throw new Error(`${relation_name} has no primary key or explicit fallback order`)
    }

    const bigint_columns = columns.filter(column_name => properties[column_name]?.format === 'bigint')
    const created_at      = properties.created_at
    const cutoff_column   = created_at?.type === 'string'
      && /timestamp|date-time/i.test(String(created_at.format ?? ''))
      ? 'created_at'
      : null
    specs.push({
      name                : relation_name,
      columns,
      primary_key,
      order_by,
      bigint_columns,
      cutoff_column,
      has_unique_identity : primary_key.length > 0,
    })
  }

  if (specs.length === 0) throw new Error('PostgREST exposed no backup relations')
  return specs.sort((left, right) => left.name.localeCompare(right.name))

}

/**
 * @description Builds deterministic relation specifications from a guarded PostgreSQL catalog read.
 * @param {Array<{name: string, columns: string[], column_types: string[], primary_key: string[], bigint_columns: string[]}>} rows Catalog relation rows.
 * @param {Record<string, string[]>} fallback_order_by Explicit stable orders for legacy relations without primary keys.
 * @returns {Array<{name: string, columns: string[], column_types: string[], primary_key: string[], order_by: string[], bigint_columns: string[], cutoff_column: null, has_unique_identity: boolean}>} Sorted relation specifications.
 */
export function relation_specs_from_catalog(rows, fallback_order_by = {}) {

  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('PostgreSQL catalog exposed no backup relations')
  }
  const specs = []
  const seen  = new Set()
  for (const row of rows) {
    const name           = row?.name
    const columns        = row?.columns
    const column_types   = row?.column_types
    const primary_key    = row?.primary_key
    const bigint_columns = row?.bigint_columns
    assert_identifier(name, 'relation name')
    if (seen.has(name)) throw new Error(`PostgreSQL catalog duplicated relation ${name}`)
    seen.add(name)
    if (!Array.isArray(columns) || columns.length === 0
        || !Array.isArray(column_types) || column_types.length !== columns.length
        || !Array.isArray(primary_key) || !Array.isArray(bigint_columns)) {
      throw new Error(`${name} has invalid PostgreSQL catalog metadata`)
    }
    for (const column_name of columns) assert_identifier(column_name, `${name} column`)
    for (const column_type of column_types) {
      if (typeof column_type !== 'string' || !column_type || column_type.length > 256) {
        throw new Error(`${name} has invalid PostgreSQL column type metadata`)
      }
    }
    for (const column_name of [...primary_key, ...bigint_columns]) {
      assert_identifier(column_name, `${name} catalog column`)
      if (!columns.includes(column_name)) {
        throw new Error(`${name} catalog column ${column_name} is missing`)
      }
    }
    const fallback = Object.hasOwn(fallback_order_by, name)
      ? fallback_order_by[name]
      : []
    for (const column_name of fallback) {
      assert_identifier(column_name, `${name} fallback column`)
      if (!columns.includes(column_name)) {
        throw new Error(`${name} fallback column ${column_name} is missing`)
      }
    }
    const order_by = primary_key.length > 0 ? primary_key : fallback
    if (order_by.length === 0) {
      throw new Error(`${name} has no primary key or explicit fallback order`)
    }
    specs.push({
      name,
      columns,
      column_types,
      primary_key,
      order_by,
      bigint_columns,
      cutoff_column      : null,
      has_unique_identity: primary_key.length > 0,
    })
  }
  return specs.sort((left, right) => left.name.localeCompare(right.name))

}

/**
 * @description Verifies that every migration-critical relation is exposed to the backup role.
 * @param {Array<{name: string}>} specs Discovered relation specifications.
 * @param {string[]} required_relations Required relation names.
 * @returns {void}
 */
export function assert_required_relations(specs, required_relations) {

  const discovered = new Set(specs.map(spec => spec.name))
  const missing    = required_relations.filter(name => !discovered.has(name))
  if (missing.length > 0) {
    throw new Error(`required backup relations are missing: ${missing.join(', ')}`)
  }

}

/**
 * @description Creates the ordered identity tuple used to verify a relation pass.
 * @param {{primary_key: string[], order_by: string[], has_unique_identity: boolean}} spec Relation specification.
 * @param {Record<string, unknown>} row Relation row.
 * @returns {string} Canonical identity tuple.
 */
export function relation_identity_key(spec, row) {

  const columns = spec.has_unique_identity ? spec.primary_key : spec.order_by
  return canonical_json(columns.map(column_name => row[column_name]))

}

/**
 * @description Validates one downloaded page and rejects adjacent duplicate primary keys early.
 * @param {{name: string, primary_key: string[], order_by: string[], bigint_columns: string[], has_unique_identity: boolean}} spec Relation specification.
 * @param {unknown[]} rows Downloaded page rows.
 * @param {{previous_identity: string | null}} identity_state Last ordered primary-key identity.
 * @returns {void}
 */
export function validate_relation_page(spec, rows, identity_state) {

  if (!Array.isArray(rows)) throw new Error(`${spec.name} returned an invalid page`)
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error(`${spec.name} returned a non-object row`)
    }
    for (const column_name of spec.order_by) {
      if (!Object.hasOwn(row, column_name)) {
        throw new Error(`${spec.name} row is missing order column ${column_name}`)
      }
    }
    for (const [column_name, value] of Object.entries(row)) {
      assert_json_value(value, spec.name, column_name)
    }
    for (const column_name of spec.bigint_columns) {
      const value = row[column_name]
      if (typeof value === 'number' && !Number.isSafeInteger(value)) {
        throw new Error(`${spec.name}.${column_name} exceeds JavaScript integer safety`)
      }
    }
    if (spec.has_unique_identity) {
      const identity = relation_identity_key(spec, row)
      if (identity_state.previous_identity === identity) {
        throw new Error(`${spec.name} returned a duplicate primary key`)
      }
      identity_state.previous_identity = identity
    }
  }

}

/**
 * @description Validates row count, JSON fidelity, bigint safety, and primary-key uniqueness.
 * @param {{name: string, primary_key: string[], order_by: string[], bigint_columns: string[], has_unique_identity: boolean}} spec Relation specification.
 * @param {unknown[]} rows Downloaded relation rows.
 * @param {number} expected_count Exact server row count.
 * @returns {{content_sha256: string, identity_sha256: string | null}} Validation hashes.
 */
export function validate_relation_rows(spec, rows, expected_count) {

  if (!Number.isSafeInteger(expected_count) || expected_count < 0) {
    throw new Error(`${spec.name} returned an invalid exact count`)
  }
  if (!Array.isArray(rows) || rows.length !== expected_count) {
    throw new Error(`${spec.name} downloaded row count does not match the exact count`)
  }

  const identity_state = { previous_identity: null }
  validate_relation_page(spec, rows, identity_state)

  if (spec.has_unique_identity) {
    const identities = new Set(rows.map(row => relation_identity_key(spec, row)))
    if (identities.size !== rows.length) {
      throw new Error(`${spec.name} returned a duplicate primary key`)
    }
  }

  const content_sha256 = createHash('sha256').update(canonical_json(rows)).digest('hex')
  const identity_hash  = createHash('sha256')
  for (const row of rows) {
    identity_hash.update(relation_identity_key(spec, row))
    identity_hash.update('\n')
  }
  const identity_sha256 = identity_hash.digest('hex')
  return { content_sha256, identity_sha256 }

}

/**
 * @description Produces bounded deterministic page windows for one exact relation count.
 * @param {number} exact_count Exact relation row count.
 * @param {number} page_size Maximum rows in one page.
 * @returns {Array<{offset: number, limit: number}>} Ordered page windows.
 */
export function relation_page_plan(exact_count, page_size) {

  if (!Number.isSafeInteger(exact_count) || exact_count < 0) {
    throw new Error('backup exact count must be a non-negative safe integer')
  }
  if (!Number.isSafeInteger(page_size) || page_size < 1 || page_size > 1000) {
    throw new Error('backup page size must be between 1 and 1000')
  }

  const pages = []
  for (let offset = 0; offset < exact_count; offset += page_size) {
    pages.push({ offset, limit: Math.min(page_size, exact_count - offset) })
  }
  return pages

}

/**
 * @description Builds a credential-free manifest for a completed logical snapshot.
 * @param {{format_version?: number, source?: string, consistency?: string, transaction_snapshot?: boolean, project_ref: string, source_url_sha256: string, started_at: string, completed_at: string, page_size: number, schema_sha256: string, tables: Array<{downloaded_count: number} & Record<string, unknown>>}} input Manifest fields.
 * @returns {BackupManifest} Safe backup manifest.
 */
export function build_manifest(input) {

  const row_count = input.tables.reduce((total, table) => total + table.downloaded_count, 0)
  return {
    format_version      : input.format_version ?? 2,
    source              : input.source ?? 'supabase_service_role_rest',
    project_ref         : input.project_ref,
    source_url_sha256   : input.source_url_sha256,
    consistency         : input.consistency ?? 'identity_stable_per_relation_at_cutoff',
    transaction_snapshot: input.transaction_snapshot ?? false,
    started_at          : input.started_at,
    completed_at        : input.completed_at,
    page_size           : input.page_size,
    schema_sha256       : input.schema_sha256,
    relation_count      : input.tables.length,
    row_count,
    relations           : input.tables,
  }

}
