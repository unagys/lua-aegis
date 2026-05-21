import * as component                                            from '@utils/components'
import { encode_fingerprint_row }                                 from '@utils/fingerprint_encoder'
import type { session_row, render_project, render_target_user }   from '@utils/sessions_render'

// - render the detail panel for a single session. shown after the user picks a session from the    - \\
// -  s:select dropdown. layout follows the design mockup:                                            - \\
// -    1. plain heading container (## Session info)                                                   - \\
// -    2. detail container with text body — Roblox username, user id, place name, job id, session id, - \\
// -        active since, script name, executor, hwid, fingerprint                                     - \\
// -    3. action row container — [Message] (secondary) + [Shutdown] (danger)                          - \\
// - the [Shutdown] button reuses the existing 2-step confirm flow via custom_id `s:k:<project>:<sid>:  - \\
// -  <discord>` — handler in session.button.ts swaps the panel to a confirm step before actually       - \\
// -  killing.                                                                                          - \\
// - sensitive identity fields (Roblox Username, Roblox User ID) wrap in `||spoilers||` so they don't   - \\
// -  leak in screenshot recordings; click-to-reveal matches the mockup intent.                         - \\

const __FALLBACK = '—'

/**
 * @description coerce an unknown metadata value into a printable string, falling back when missing.
 * @param {unknown} v
 * @returns {string | null}
 */
function __md_string(v: unknown): string | null {

  if (typeof v === 'string' && v.length > 0) return v
  if (typeof v === 'number') return String(v)
  return null

}

/**
 * @description build the deterministic 4-row fingerprint block. each row encodes one source value
 *   into 6 emoji squares so operators can visually compare identity across sessions / users.
 *   missing inputs render as a row of em-dashes.
 * @param {session_row} session
 * @returns {string}
 */
function __fingerprint_block(session: session_row): string {

  const __md = (session.metadata ?? {}) as Record<string, unknown>

  return [
    '**Fingerprint:**',
    `${encode_fingerprint_row(__md_string(__md.region))} → Country`,
    `${encode_fingerprint_row(__md_string(__md.executor))} → Executor Name`,
    `${encode_fingerprint_row(session.ip_hash ?? null)} → IP Address`,
    `${encode_fingerprint_row(__md_string(__md.uid))} → Roblox Account ID`,
  ].join('\n')

}

/**
 * @description build the detail-view ephemeral message for one session. caller spreads into
 *   interaction.editReply (or reply). target.id drives the [Message]/[Shutdown] custom_ids so the
 *   downstream button handlers can re-render or refresh against the same target.
 * @param {render_target_user} target  - Discord user whose session is being viewed
 * @param {render_project}     project - project context (uuid in custom_ids, name shown in field)
 * @param {session_row}        session - the picked session
 * @returns {ReturnType<typeof component.build_message>}
 */
export function render_session_detail(

  target : render_target_user,
  project: render_project,
  session: session_row,

): ReturnType<typeof component.build_message> {

  const __cid_btn = (action: string) => `s:${action}:${project.uuid}:${session.session_id}:${target.id}`

  const __md             = (session.metadata ?? {}) as Record<string, unknown>
  const __username       = session.roblox_username ?? __md_string(__md.roblox_username)
  const __roblox_uid     = __md_string(__md.uid)
  const __job_id         = __md_string(__md.job_id)
  const __executor       = __md_string(__md.executor)
  const __script_label   = session.script_name
    ? `${session.script_name}${session.script_version ? ` v${session.script_version}` : ''}`
    : null

  const __detail_lines = [
    `- **Roblox Username:** ${__username   ? `||${__username}||`   : __FALLBACK}`,
    `- **Roblox User ID:** ${__roblox_uid ? `||${__roblox_uid}||` : __FALLBACK}`,
    `- **Place Name:** ${session.place_name ?? __FALLBACK} (\`${session.place_id ?? __FALLBACK}\`)`,
    `- **Job id:** ${__job_id ? `\`${__job_id}\`` : __FALLBACK}`,
    `- **Session ID:** \`${session.session_id}\``,
    `- **Expires:** <t:${session.expires_at}:F> (<t:${session.expires_at}:R>)`,
    `- **Executions:** ${session.executions}`,
    `- **Started:** ${session.started ? 'Yes' : 'No'}`,
    `- **Project:** \`${project.name || project.uuid.slice(0, 8)}\``,
    `- **Script Name:** ${__script_label ?? __FALLBACK}`,
    `- **Executor:** ${__executor ?? __FALLBACK}`,
    `- **HWID:** ${session.hwid_hash ? `\`${session.hwid_hash}\`` : __FALLBACK}`,
    '',
    __fingerprint_block(session),
  ].join('\n')

  // - detail body: section + thumbnail accessory when we have a Roblox avatar URL, plain text     - \\
  // -  fallback otherwise (FFA / no-uid sessions). Section renders the avatar on the right edge of  - \\
  // -  the container — matches the original mockup intent.                                           - \\
  const __detail_child = session.roblox_avatar_url
    ? component.section({
        content  : __detail_lines,
        accessory: component.thumbnail(session.roblox_avatar_url),
      })
    : component.text(__detail_lines)

  return component.build_message({
    components: [
      component.container({
        components: [component.text('## Session info')],
      }),
      component.container({
        components: [__detail_child],
      }),
      component.container({
        components: [
          component.action_row(
            component.secondary_button('Message',  __cid_btn('m')),
            component.danger_button   ('Shutdown', __cid_btn('k')),
          ),
        ],
      }),
    ],
  })

}
