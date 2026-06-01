import * as component from '@utils/components'

// - render the buyer-facing panel message that lives in a server channel after /set_panel.          - \\
// -  layout matches the design spec (two top-level containers):                                       - \\
// -    1. heading container  → ## {title}\n{description}                                              - \\
// -    2. action  container  → 5-button row (Redeem Key, Get Script, Get Role, Reset HWID, Get Stats) - \\
// -  custom_ids: pb:<action>:<panel_id> — handlers parse the action + look up the panel row.           - \\
// - panel_id (uuid 36 chars) + the longest prefix `pb:redeem:` (10 chars) = 46 chars, well under       - \\
// -  Discord's 100-char custom_id ceiling.                                                              - \\

const __default_title_template = '{project_name} Control Panel'
const __default_description    = 'Manage your script access for {project_name} project.\n\nAlready a buyer? Use the buttons below to redeem your key, get the script, or grab your role.'

/**
 * @description build the default panel title given a project name. mirrors the design mockup.
 * @param {string} project_name
 * @returns {string}
 */
export function default_panel_title(project_name: string): string {

  return __default_title_template.replace('{project_name}', project_name)

}

/**
 * @description build the default panel description given a project name. used as the modal pre-fill
 *   so the operator only edits if they want a non-default copy.
 * @param {string} project_name
 * @returns {string}
 */
export function default_panel_description(project_name: string): string {

  return __default_description.replaceAll('{project_name}', project_name)

}

/**
 * @description build the buyer-facing panel message body. caller posts the result to the panel's
 *   target channel via channel.send(). after the post returns, the caller patches message_id on
 *   the bot_guild_panels row.
 * @param {object} options
 * @param {string} options.panel_id     - bot_guild_panels.id (uuid) — embedded in every button custom_id
 * @param {string} options.title        - effective title (custom from modal, or default_panel_title)
 * @param {string} options.description  - effective description
 * @returns {ReturnType<typeof component.build_message>}
 */
export function render_panel_message(options: {

  panel_id   : string
  title      : string
  description: string

}): ReturnType<typeof component.build_message> {

  const __cid = (action: string) => `pb:${action}:${options.panel_id}`

  // - per spec: container 1 holds ONE text component combining the heading + description with \n     -\\
  // -  separators (not two text components). discord renders both shapes the same, but matching the   -\\
  // -  exact structure keeps the panel.message.md flowchart 1:1 with what ships.                       -\\
  return component.build_message({
    components: [
      component.container({
        components: [component.text(`## ${options.title}\n${options.description}`)],
      }),
      component.container({
        components: [
          component.action_row(
            component.success_button  ('Redeem Key', __cid('redeem')),
            component.primary_button  ('Get Script', __cid('script')),
            component.secondary_button('Get Role',   __cid('role')),
            component.secondary_button('Reset HWID', __cid('hwid')),
            component.secondary_button('Get Stats',  __cid('stats')),
          ),
        ],
      }),
    ],
  })

}

/**
 * @description build a deep-link to the panel message itself (Discord message URL). when message_id
 *   is null (panel registered but the channel POST failed mid-setup), falls back to a plain channel
 *   mention so the user still has somewhere clickable to land. the URL form jumps the reader straight
 *   to the panel message; the channel-mention form just opens the channel.
 * @param {{ guild_id: string; channel_id: string; message_id: string | null }} panel
 * @returns {string}
 */
export function panel_link(panel: { guild_id: string; channel_id: string; message_id: string | null }): string {

  if (panel.message_id) {
    return `https://discord.com/channels/${panel.guild_id}/${panel.channel_id}/${panel.message_id}`
  }
  return `<#${panel.channel_id}>`

}

/**
 * @description parse a `pb:<action>:<panel_id>[:<extra>]` custom_id into its parts. panel_id is a
 *   UUID (no colons). `extra` is an optional 4th segment — e.g. the chosen key's user_id that
 *   Mobile Copy threads through so a multi-key user gets the same key they selected in Get Script.
 *   returns null on malformed input (stale custom_id, bot version mismatch).
 * @param {string} custom_id
 * @returns {{ action: string; panel_id: string; extra?: string } | null}
 */
export function parse_panel_button_id(custom_id: string): { action: string; panel_id: string; extra?: string } | null {

  const __parts = custom_id.split(':')
  if (__parts.length < 3 || __parts[0] !== 'pb') return null
  const __action   = __parts[1]
  const __panel_id = __parts[2]
  const __extra    = __parts[3]
  if (!__action || !__panel_id) return null
  return { action: __action, panel_id: __panel_id, extra: __extra || undefined }

}
