import * as component from '@utils/components'

// - render the project-picker dropdown shown when a slash command lands on a multi-project guild     - \\
// -  and the invoker can manage more than one of the bound projects. pairs with the                   - \\
// -  project_pick:<nonce> select-menu handler — the pending action descriptor is held server-side     - \\
// -  keyed by nonce.                                                                                   - \\
// - layout follows panel.message.md spec: two top-level containers, no accent stripe.                  - \\
// -    container 1: heading ("## {action_label} for <@id>") + sub-text                                  - \\
// -    container 2: select-menu picker (label = project name, description = "Total users: N, ID: …")    - \\

export interface picker_target {
  id  : string
  tag : string
}

export interface picker_project {
  uuid       : string
  name       : string
  user_count?: number
}

/**
 * @description build the project-picker message body. caller spreads the return into editReply.
 * @param {picker_target}     target       - Discord user the action will run against (shown in heading)
 * @param {picker_project[]}  projects     - projects the invoker can manage (already filtered upstream)
 * @param {string}            nonce        - pending-action nonce — embedded in the select custom_id
 * @param {string}            action_label - capitalized action sentence shown in the heading
 *                                            ("Whitelist", "Blacklist", "Reset HWID", etc.)
 * @returns {ReturnType<typeof component.build_message>}
 */
export function render_project_picker(

  target      : picker_target,
  projects    : picker_project[],
  nonce       : string,
  action_label: string,

): ReturnType<typeof component.build_message> {

  // - Discord caps select-menu options at 25. surface a footer hint in the heading container when    -\\
  // -  truncated so the operator knows there are more projects than what's shown.                     -\\
  const __shown     = projects.slice(0, 25)
  const __truncated = projects.length > __shown.length

  const __options = __shown.map(p => {
    const __name  = (p.name || 'Untitled Project').slice(0, 100)
    const __users = typeof p.user_count === 'number' ? `Total users: ${p.user_count}` : 'Total users: ?'
    const __id    = `Project id: ${p.uuid.slice(0, 8)}…`
    return {
      label      : __name,
      value      : p.uuid,
      description: `${__users}, ${__id}`.slice(0, 100),
    }
  })

  const __heading_lines: string[] = [
    `## ${action_label} for <@${target.id}>`,
    'Select a project to continue.',
  ]
  if (__truncated) {
    __heading_lines.push(`-# Showing **${__shown.length}** of \`${projects.length}\` projects.`)
  }

  return component.build_message({
    components: [
      component.container({
        components: [component.text(__heading_lines.join('\n'))],
      }),
      component.container({
        components: [
          component.select_menu(
            `project_pick:${nonce}`,
            'Select Project',
            __options,
          ),
        ],
      }),
    ],
  })

}
