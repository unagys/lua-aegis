import { ThreadChannel, Message, Collection }  from 'discord.js'
import { ticket_meta, get_ticket_config }      from '@bot/features/tickets/ticket.config'

// - builds a self-contained HTML transcript from a thread's message history. requires the           - \\
// - MessageContent privileged intent (ticket_settings.transcripts) for .content to be populated.     - \\

const __max_messages = 1000
const __page_size    = 100

/**
 * @description escape a string for safe embedding in HTML
 * @param {string} value
 * @returns {string}
 */
function __escape(value: string): string {

  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

}

/**
 * @description render fetched messages (chronological) into an HTML document
 * @param {Message[]} messages
 * @param {ticket_meta} meta
 * @returns {string}
 */
function __render_html(messages: Message[], meta: ticket_meta): string {

  const c    = get_ticket_config(meta.type)
  const rows = messages.map(m => {

    const when    = new Date(m.createdTimestamp).toISOString().replace('T', ' ').slice(0, 19)
    const author  = __escape(m.author?.tag ?? 'unknown')
    const body    = m.content ? __escape(m.content).replace(/\n/g, '<br>') : '<em>(no text)</em>'
    const files   = [...m.attachments.values()]
      .map(a => `<div class="att"><a href="${__escape(a.url)}">${__escape(a.name ?? 'attachment')}</a></div>`)
      .join('')

    return `<div class="msg"><div class="meta"><span class="time">${when}</span> <span class="author">${author}</span></div><div class="body">${body}</div>${files}</div>`

  }).join('\n')

  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<title>${__escape(c.label)} transcript — ${__escape(meta.thread_id)}</title>`,
    '<style>body{background:#1e1f22;color:#dbdee1;font:14px/1.5 system-ui,sans-serif;margin:0;padding:24px}',
    'h1{font-size:18px}.msg{padding:8px 0;border-bottom:1px solid #2b2d31}.meta{font-size:12px;color:#949ba4}',
    '.author{color:#fff;font-weight:600}.body{margin-top:2px;white-space:pre-wrap}.att a{color:#00a8fc}</style>',
    '</head><body>',
    `<h1>${__escape(c.label)} Ticket Transcript</h1>`,
    `<p>Ticket: ${__escape(meta.thread_id)} • Owner: ${__escape(meta.owner_id)} • Messages: ${messages.length}</p>`,
    rows,
    '</body></html>',
  ].join('\n')

}

/**
 * @description fetch a thread's full message history (capped) and render it to an HTML string.
 *   returns null on any failure so the close flow can continue without a transcript.
 * @param {ThreadChannel} thread
 * @param {ticket_meta} meta
 * @returns {Promise<string | null>}
 */
export async function build_transcript_html(thread: ThreadChannel, meta: ticket_meta): Promise<string | null> {

  try {

    const collected: Message[] = []
    let before: string | undefined = undefined

    while (collected.length < __max_messages) {
      const batch: Collection<string, Message> = await thread.messages.fetch({ limit: __page_size, before })
      if (batch.size === 0) break
      const arr: Message[] = [...batch.values()]
      collected.push(...arr)
      before = arr[arr.length - 1].id
      if (batch.size < __page_size) break
    }

    collected.reverse()
    return __render_html(collected, meta)

  } catch {
    return null
  }

}
