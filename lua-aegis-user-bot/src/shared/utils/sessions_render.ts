import * as component from '@utils/components'

// - shared session-list renderer used by /view_session, every session button/modal/select handler   - \\
// -  refresh path, and the new /kill_session + /notify_session commands.                              - \\
// - layout: two top-level containers.                                                                  - \\
// -    1. heading container  → ## Active Sessions for <@id>                                            - \\
// -    2. picker  container  → string-select menu (one option per session)                             - \\
// -    0 sessions             → single container with the "no active sessions" line (no color)         - \\
// -    >25 sessions           → first 25 + footer hint pointing to /kill_session for the long tail.    - \\
// - the picker custom_id is `s:select:<project_uuid>:<discord_id>`. handler in                         - \\
// -  session_picker.select-menu.ts pops the chosen session_id (interaction.values[0]) and renders the  - \\
// -  full detail view via session_detail_render.                                                       - \\

// - shape mirrors aegis.user_sessions_payload.sessions[i] — kept local so callers can construct it.   - \\
// -  the select-menu renderer reads session_id / place_name / roblox_username / metadata.executor +    - \\
// -  created_at; the optional fields flow through for the detail view (session_detail_render.ts).      - \\
export interface session_row {
  session_id        : string
  place_id          : string | null
  place_name       ?: string | null
  expires_at        : number
  executions        : number
  started           : boolean
  script_id        ?: string | null
  script_name      ?: string | null
  script_version   ?: string | null
  hwid_hash        ?: string | null
  ip_hash          ?: string | null
  metadata         ?: Record<string, unknown> | null
  roblox_username  ?: string | null
  roblox_avatar_url?: string | null
  created_at       ?: string
}

// - the project this session list belongs to. uuid drives custom_ids; name drives the user-facing  - \\
// -  heading.                                                                                        - \\
export interface render_project {
  uuid: string
  name: string
}

export interface render_target_user {
  id  : string
  tag : string
}

const __MAX_OPTIONS_PER_SELECT = 25  // - Discord limit on select-menu options per menu. - \\

/**
 * @description render a short relative-time string like "5m ago" / "2h ago" / "3d ago". select-menu
 *   description doesn't render Discord <t:…:R> timestamps, so we precompute a static label.
 * @param {string | undefined} iso - ISO-8601 timestamp (session.created_at)
 * @returns {string}
 */
function __since(iso: string | undefined): string {

  if (!iso) return 'just now'
  const __ms = Date.now() - new Date(iso).getTime()
  if (!Number.isFinite(__ms) || __ms < 0) return 'just now'

  const __s = Math.floor(__ms / 1000)
  if (__s < 60)         return `${__s}s ago`
  const __m = Math.floor(__s / 60)
  if (__m < 60)         return `${__m}m ago`
  const __h = Math.floor(__m / 60)
  if (__h < 24)         return `${__h}h ago`
  const __d = Math.floor(__h / 24)
  return `${__d}d ago`

}

/**
 * @description build a select-menu option for one session. value = bare session_id (read by the
 *   picker handler from interaction.values[0]). label = `#N - Session <roblox_username>` falling
 *   back to a short session-id slice when the username isn't resolved. description = place name +
 *   relative "since" timestamp.
 * @param {session_row} s
 * @param {number}      idx_one_based
 * @returns {{ label: string; value: string; description?: string }}
 */
function __session_option(s: session_row, idx_one_based: number): { label: string; value: string; description?: string } {

  const __md       = (s.metadata ?? {}) as Record<string, unknown>
  const __md_user  = typeof __md.roblox_username === 'string' ? __md.roblox_username : null
  const __username = s.roblox_username ?? __md_user ?? `${s.session_id.slice(0, 8)}…`
  const __place    = s.place_name ?? (s.place_id ? `place ${s.place_id}` : 'unknown place')

  const __label = `#${idx_one_based} - Session ${__username}`.slice(0, 100)
  const __desc  = `${__place} - Since ${__since(s.created_at)}`.slice(0, 100)
  return { label: __label, value: s.session_id, description: __desc }

}

/**
 * @description build the ephemeral session-list message body for a target user on one project.
 *   layout: two top-level containers — one for the heading, one for the select-menu picker.
 *   callers spread the return into editReply / reply.
 * @param {render_target_user} target   - Discord user whose sessions are being viewed
 * @param {render_project}     project  - project context (uuid drives custom_id, name shown in heading)
 * @param {session_row[]}      sessions - active session list returned by aegis.user_sessions
 * @returns {ReturnType<typeof component.build_message>}
 */
export function render_sessions_message(

  target  : render_target_user,
  project : render_project,
  sessions: session_row[],

): ReturnType<typeof component.build_message> {

  const __project_label = project.name || project.uuid.slice(0, 8)

  // !!! tier 0: empty list !!! \\
  if (sessions.length === 0) {
    return component.build_message({
      components: [
        component.container({
          components: [component.text(`No active sessions for <@${target.id}> on \`${__project_label}\`.`)],
        }),
      ],
    })
  }

  // !!! select-menu picker — split heading + picker into two containers per the design spec !!! \\

  const __overflow = sessions.length > __MAX_OPTIONS_PER_SELECT
  const __shown    = __overflow ? sessions.slice(0, __MAX_OPTIONS_PER_SELECT) : sessions

  const __options = __shown.map((s, i) => __session_option(s, i + 1))
  const __cid_sel = `s:select:${project.uuid}:${target.id}`

  const __picker_components: Parameters<typeof component.container>[0]['components'] = [
    component.select_menu(__cid_sel, 'Session list', __options),
  ]

  if (__overflow) {
    __picker_components.push(component.divider())
    __picker_components.push(component.text(
      `Showing **${__MAX_OPTIONS_PER_SELECT}** of \`${sessions.length}\` sessions. Use \`/kill_session session_id:<id>\` for the rest.`,
    ))
  }

  return component.build_message({
    components: [
      component.container({
        components: [component.text(`## Active Sessions for <@${target.id}>`)],
      }),
      component.container({
        components: __picker_components,
      }),
    ],
  })

}
