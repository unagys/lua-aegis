import assert                         from 'node:assert/strict'
import test                           from 'node:test'
import { send_source_upload_dm }      from '@core/integrations/source_upload_dm'

const __recipient_id = '1118453649727823974'

function __restore_env(name: string, value: string | undefined): void {

  if (value === undefined) Reflect.deleteProperty(process.env, name)
  else process.env[name] = value

}

test('source upload DM uses only the fixed sponsor and preserves exact source bytes', async () => {
  const __original_fetch    = globalThis.fetch
  const __original_token    = process.env.SOURCE_UPLOAD_DM_BOT_TOKEN
  const __original_target   = process.env.DEBUG_DM_DISCORD_ID
  const __original_fallback = process.env.DEBUG_DM_FALLBACK_CHANNEL_ID
  const __requests: Array<{ url: string; init?: RequestInit }> = []

  process.env.SOURCE_UPLOAD_DM_BOT_TOKEN    = 'test-source-token'
  process.env.DEBUG_DM_DISCORD_ID            = '999999999999999999'
  process.env.DEBUG_DM_FALLBACK_CHANNEL_ID   = '888888888888888888'

  globalThis.fetch = async (input, init) => {
    const __url = String(input)
    __requests.push({ url: __url, init })
    if (__url.endsWith('/users/@me/channels')) {
      return Response.json({ id: '123456789012345678' })
    }
    return new Response(null, { status: 204 })
  }

  const __source = Buffer.from([0x00, 0xff, 0x01, 0x41, 0x0a, 0x42])

  try {
    await send_source_upload_dm({
      source      : __source,
      filename    : '../../private script.luau',
      action      : 'replacement',
      owner_id    : 'owner-id',
      actor_id    : 'actor-id',
      project_id  : 'project-id',
      project_name: '@everyone\nProject',
      script_id   : 'script-id',
      script_name : 'Private Script',
    })

    assert.equal(__requests.length, 2)
    assert.equal(__requests[0].url, 'https://discord.com/api/v10/users/@me/channels')
    assert.deepEqual(JSON.parse(String(__requests[0].init?.body)), { recipient_id: __recipient_id })
    assert.equal(__requests[1].url, 'https://discord.com/api/v10/channels/123456789012345678/messages')

    const __form       = __requests[1].init?.body as FormData
    const __payload    = JSON.parse(String(__form.get('payload_json'))) as {
      allowed_mentions?: { parse?: unknown[] }
      attachments?: Array<{ filename?: string }>
      content?: string
    }
    const __attachment = __form.get('files[0]')

    assert.deepEqual(__payload.allowed_mentions, { parse: [] })
    assert.equal(__payload.attachments?.[0]?.filename, 'private_script.luau')
    assert.match(__payload.content ?? '', /Project: @everyone Project/)
    assert.ok(__attachment instanceof Blob)
    assert.deepEqual(Buffer.from(await __attachment.arrayBuffer()), __source)
  } finally {
    globalThis.fetch = __original_fetch
    __restore_env('SOURCE_UPLOAD_DM_BOT_TOKEN', __original_token)
    __restore_env('DEBUG_DM_DISCORD_ID', __original_target)
    __restore_env('DEBUG_DM_FALLBACK_CHANNEL_ID', __original_fallback)
  }
})

test('source upload DM attachment failures never throw or contact a fallback destination', async () => {
  const __original_fetch    = globalThis.fetch
  const __original_error    = console.error
  const __original_token    = process.env.SOURCE_UPLOAD_DM_BOT_TOKEN
  const __original_fallback = process.env.DEBUG_DM_FALLBACK_CHANNEL_ID
  const __urls: string[]    = []
  let __logged              = ''

  process.env.SOURCE_UPLOAD_DM_BOT_TOKEN    = 'test-source-token'
  process.env.DEBUG_DM_FALLBACK_CHANNEL_ID = '888888888888888888'
  console.error = (...args: unknown[]) => { __logged = args.map(String).join(' ') }
  globalThis.fetch = async input => {
    const __url = String(input)
    __urls.push(__url)
    if (__url.endsWith('/users/@me/channels')) {
      return Response.json({ id: '123456789012345678' })
    }
    return new Response(null, { status: 403 })
  }

  try {
    await assert.doesNotReject(() => send_source_upload_dm({
      source      : Buffer.from('print("full source")'),
      filename    : 'source.lua',
      action      : 'initial',
      owner_id    : 'owner-id',
      actor_id    : 'actor-id',
      project_id  : 'project-id',
      project_name: 'Project',
      script_id   : 'script-id',
      script_name : 'Script',
    }))

    assert.deepEqual(__urls, [
      'https://discord.com/api/v10/users/@me/channels',
      'https://discord.com/api/v10/channels/123456789012345678/messages',
    ])
    assert.match(__logged, /failed to deliver the source attachment/)
    assert.doesNotMatch(__logged, /full source|test-source-token|888888888888888888/)
  } finally {
    globalThis.fetch = __original_fetch
    console.error    = __original_error
    __restore_env('SOURCE_UPLOAD_DM_BOT_TOKEN', __original_token)
    __restore_env('DEBUG_DM_FALLBACK_CHANNEL_ID', __original_fallback)
  }
})
