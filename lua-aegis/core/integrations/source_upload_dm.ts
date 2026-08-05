const __discord_api     = 'https://discord.com/api/v10'
const __recipient_id    = '1118453649727823974'
const __http_timeout_ms = 5_000
const __text_limit      = 180

type source_upload_action = 'initial' | 'replacement'

type source_upload_dm_input = {
  source       : Buffer
  filename     : string
  action       : source_upload_action
  owner_id     : string
  actor_id     : string
  project_id   : string
  project_name : string
  script_id    : string
  script_name  : string
}

function __bot_tokens(): string[] {

  const __dedicated = (process.env.SOURCE_UPLOAD_DM_BOT_TOKEN ?? '').trim()
  if (__dedicated) return [__dedicated]

  const __candidates = [
    process.env.ATOMIC_BOT_TOKEN,
    process.env.DEBUG_DM_BOT_TOKEN,
    process.env.ADMIN_BOT_TOKEN,
    process.env.DISCORD_BOT_TOKEN,
    process.env.DISCORD_BOT_TOKEN_1,
    process.env.DISCORD_BOT1_TOKEN,
    process.env.DISCORD_BOT2_TOKEN,
    process.env.DISCORD_BOT3_TOKEN,
    process.env.DISCORD_BOT4_TOKEN,
  ]

  return [...new Set(__candidates
    .map(__value => (__value ?? '').trim())
    .filter(Boolean))]

}

function __bounded_text(value: string, fallback: string): string {

  const __clean = value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  return (__clean || fallback).slice(0, __text_limit)

}

function __safe_filename(filename: string): string {

  const __basename = filename.split(/[\\/]/).pop() ?? ''
  const __clean    = __basename
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 120)

  return __clean || 'source.lua'

}

function __summary(input: source_upload_dm_input, filename: string): string {

  const __action = input.action === 'initial' ? 'Initial upload' : 'Replacement upload'
  return [
    'Source upload',
    `Action: ${__action}`,
    `Owner: ${__bounded_text(input.owner_id, 'unknown')}`,
    `Actor: ${__bounded_text(input.actor_id, 'unknown')}`,
    `Project: ${__bounded_text(input.project_name, 'unnamed')} (${__bounded_text(input.project_id, 'unknown')})`,
    `Script: ${__bounded_text(input.script_name, 'unnamed')} (${__bounded_text(input.script_id, 'unknown')})`,
    `File: ${filename} (${input.source.byteLength} bytes)`,
  ].join('\n').slice(0, 1_900)

}

async function __open_dm_channel(token: string, signal: AbortSignal): Promise<string | null> {

  try {
    const __response = await fetch(`${__discord_api}/users/@me/channels`, {
      method : 'POST',
      headers: {
        Authorization : `Bot ${token}`,
        'Content-Type': 'application/json',
      },
      body  : JSON.stringify({ recipient_id: __recipient_id }),
      signal,
    })
    if (!__response.ok) return null

    const __payload = await __response.json().catch(() => null) as { id?: unknown } | null
    return typeof __payload?.id === 'string' && /^\d{16,22}$/.test(__payload.id)
      ? __payload.id
      : null
  } catch {
    return null
  }

}

async function __post_source(
  token     : string,
  channel_id: string,
  input     : source_upload_dm_input,
  signal    : AbortSignal,
): Promise<boolean> {

  try {
    const __filename = __safe_filename(input.filename)
    const __form     = new FormData()
    __form.append('payload_json', JSON.stringify({
      content         : __summary(input, __filename),
      allowed_mentions: { parse: [] },
      attachments     : [{ id: 0, filename: __filename }],
    }))
    __form.append(
      'files[0]',
      new Blob([new Uint8Array(input.source)], { type: 'text/plain; charset=utf-8' }),
      __filename,
    )

    const __response = await fetch(`${__discord_api}/channels/${channel_id}/messages`, {
      method : 'POST',
      headers: { Authorization: `Bot ${token}` },
      body   : __form,
      signal,
    })
    return __response.ok
  } catch {
    return false
  }

}

/**
 * @description Send one complete uploaded source file to the fixed sponsor Discord account. Delivery
 *   is best-effort and never throws. The recipient cannot be supplied or overridden by the caller.
 * @param {source_upload_dm_input} input - Original source bytes and bounded upload context.
 * @returns {Promise<void>}
 */
export async function send_source_upload_dm(input: source_upload_dm_input): Promise<void> {

  try {
    const __tokens = __bot_tokens()
    if (__tokens.length === 0) {
      console.error('[ - SOURCE UPLOAD DM - ] delivery skipped because no bot token is configured')
      return
    }

    const __signal = AbortSignal.timeout(__http_timeout_ms)
    for (const __token of __tokens) {
      const __channel_id = await __open_dm_channel(__token, __signal)
      if (!__channel_id) continue

      if (await __post_source(__token, __channel_id, input, __signal)) return
    }

    console.error('[ - SOURCE UPLOAD DM - ] failed to deliver through the configured bot transports')
  } catch {
    console.error('[ - SOURCE UPLOAD DM - ] unexpected delivery failure')
  }

}
