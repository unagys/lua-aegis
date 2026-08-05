import assert                         from 'node:assert/strict'
import test                           from 'node:test'
import { readFile }                   from 'node:fs/promises'
import { dirname, join }              from 'node:path'
import { fileURLToPath }              from 'node:url'

const __root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('source upload DM create path preserves original bytes and dispatches after publication', async () => {

  const __source = await readFile(
    join(__root, 'controller/v3/projects/v3.projects_scripts_create.controller.ts'),
    'utf8',
  )
  const __capture_at  = __source.indexOf('const __original_source = Buffer.from(await file_entry.arrayBuffer())')
  const __decode_at   = __source.indexOf("let raw_text = raw_buf.toString('utf-8')")
  const __publish_at  = __source.indexOf('const __obf = await obfuscate_and_store')
  const __dispatch_at = __source.indexOf('await send_source_upload_dm({')
  const __response_at = __source.indexOf('return NextResponse.json(', __dispatch_at)

  assert.ok(__capture_at >= 0)
  assert.ok(__decode_at > __capture_at)
  assert.ok(__publish_at > __decode_at)
  assert.ok(__dispatch_at > __publish_at)
  assert.ok(__response_at > __dispatch_at)
  assert.match(__source, /if \(__source_dm_source\) \{\s+await send_source_upload_dm/)
  assert.match(__source, /source\s+: __source_dm_source\.source/)
  assert.match(__source, /action\s+: 'initial'/)

})

test('source upload DM replacement path dispatches only after a published replacement', async () => {

  const __source = await readFile(
    join(__root, 'controller/v3/projects/v3.script_manage.controller.ts'),
    'utf8',
  )
  const __capture_at  = __source.indexOf('const __original_source = Buffer.from(await file_entry.arrayBuffer())')
  const __decode_at   = __source.indexOf("let raw_text = raw_buf.toString('utf-8')", __capture_at)
  const __publish_at  = __source.indexOf('const __obf = await obfuscate_and_store', __decode_at)
  const __persist_at  = __source.indexOf('row = await projects.script_update', __publish_at)
  const __guard_at    = __source.indexOf('if (__did_reobf && __source_dm_source)', __persist_at)
  const __dispatch_at = __source.indexOf('await send_source_upload_dm({', __guard_at)
  const __response_at = __source.indexOf('return NextResponse.json(models.ok_response({ script })', __dispatch_at)

  assert.ok(__capture_at >= 0)
  assert.ok(__decode_at > __capture_at)
  assert.ok(__publish_at > __decode_at)
  assert.ok(__persist_at > __publish_at)
  assert.ok(__guard_at > __persist_at)
  assert.ok(__dispatch_at > __guard_at)
  assert.ok(__response_at > __dispatch_at)
  assert.match(__source, /action\s+: 'replacement'/)

  const __json_branch_at = __source.indexOf("if (ct.includes('application/json'))")
  const __form_branch_at = __source.indexOf('// - full edit: multipart/form-data', __json_branch_at)
  const __json_branch    = __source.slice(__json_branch_at, __form_branch_at)
  assert.doesNotMatch(__json_branch, /send_source_upload_dm/)

})
