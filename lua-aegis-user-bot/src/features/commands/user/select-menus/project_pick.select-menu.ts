import { StringSelectMenuInteraction }     from 'discord.js'
import { register_select }                 from '@discord/registry'
import { component, error }                from '@utils'
import { resolve_project_for_button }      from '@utils/permissions'
import { pop_pending }                     from '@utils/project_pending_action'

import { action_view }            from '@commands/user/view_session.commands'
import { action_shutdown_all }    from '@commands/user/shutdown_session.commands'
import { action_message_all }     from '@commands/user/message_session.commands'
import { action_hwid_reset }      from '@commands/user/force_resethwid.commands'
import { action_kill_one }        from '@commands/user/kill_session.commands'
import { action_notify_one }      from '@commands/user/notify_session.commands'
import { action_whitelist_one }   from '@commands/whitelist/whitelist.commands'
import { action_mass_whitelist }  from '@commands/whitelist/mass_whitelist.commands'
import { action_unwhitelist }     from '@commands/whitelist/un_whitelist.commands'
import { action_blacklist }       from '@commands/whitelist/blacklist.commands'
import { action_unblacklist }     from '@commands/whitelist/unblacklist.commands'
import { action_bulk_key }        from '@commands/whitelist/bulk_key.commands'

// - project-picker dispatcher. custom_id: project_pick:<nonce>. when a session command lands on a      - \\
// - multi-project guild without an explicit `panel:` arg, it stashes a pending_action keyed by nonce   - \\
// - and renders a select-menu picker; this handler pops the record on selection and routes to the      - \\
// - command's exported action helper against the chosen project.                                       - \\
// - security: only the original slash invoker can complete the pick (cross-checked via invoker_id      - \\
// - in the cached record). manager-role gate runs again via resolve_project_for_button.                - \\

register_select('project_pick:', async (interaction: StringSelectMenuInteraction) => {

  await interaction.deferUpdate()

  const __nonce        = interaction.customId.slice('project_pick:'.length)
  const __project_uuid = interaction.values[0]

  if (!__nonce || !__project_uuid) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [component.text('This picker is from an older message. Re-run the slash command.')],
          }),
        ],
      }),
    })
    return
  }

  const __pending = pop_pending(__nonce)
  if (!__pending) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.warning,
            components  : [component.text('This pick has expired or was already used. Re-run the slash command.')],
          }),
        ],
      }),
    })
    return
  }

  if (__pending.invoker_id !== interaction.user.id) {
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [component.text('Only the user who ran the original command can pick a project here.')],
          }),
        ],
      }),
    })
    return
  }

  const ctx = await resolve_project_for_button(interaction, __project_uuid)
  if (!ctx.ok) { await interaction.editReply(ctx.reply); return }

  // - prefer the cached project_name (from the picker render) over what resolve_project_for_button   -\\
  // -  resolved, so the result message uses the same label the user just clicked.                     -\\
  const __project_name = __pending.project_names[__project_uuid] ?? ctx.project_name

  const __dispatch_ctx = {
    project_uuid: __project_uuid,
    project_name: __project_name,
    api_key     : ctx.api_key,
  }

  // - resolve target tag for renderers that show it. fail-soft: fall back to the bare snowflake. -\\
  const __target_user = await interaction.client.users.fetch(__pending.user_id).catch(() => null)
  const __user_tag    = __target_user?.tag ?? __pending.user_id

  try {

    switch (__pending.kind) {

      case 'view':
        await action_view(interaction, __dispatch_ctx, { user_id: __pending.user_id, user_tag: __user_tag })
        return

      case 'shutdown':
        await action_shutdown_all(interaction, __dispatch_ctx, { user_id: __pending.user_id })
        return

      case 'message': {
        if (!__pending.message_text) {
          await interaction.editReply({
            ...component.build_message({
              components: [
                component.container({
                  accent_color: component.accent.danger,
                  components  : [component.text('Pending action lost its message text. Re-run `/message_session`.')],
                }),
              ],
            }),
          })
          return
        }
        await action_message_all(interaction, __dispatch_ctx, {
          user_id     : __pending.user_id,
          message_text: __pending.message_text,
        })
        return
      }

      case 'hwid':
        await action_hwid_reset(interaction, __dispatch_ctx, { user_id: __pending.user_id })
        return

      case 'kill': {
        if (!__pending.session_id) {
          await interaction.editReply({
            ...component.build_message({
              components: [
                component.container({
                  accent_color: component.accent.danger,
                  components  : [component.text('Pending action lost its session id. Re-run `/kill_session`.')],
                }),
              ],
            }),
          })
          return
        }
        await action_kill_one(interaction, __dispatch_ctx, {
          user_id   : __pending.user_id,
          user_tag  : __user_tag,
          session_id: __pending.session_id,
        })
        return
      }

      case 'notify': {
        if (!__pending.session_id || !__pending.message_text) {
          await interaction.editReply({
            ...component.build_message({
              components: [
                component.container({
                  accent_color: component.accent.danger,
                  components  : [component.text('Pending action lost its session id or message text. Re-run `/notify_session`.')],
                }),
              ],
            }),
          })
          return
        }
        await action_notify_one(interaction, __dispatch_ctx, {
          user_id     : __pending.user_id,
          user_tag    : __user_tag,
          session_id  : __pending.session_id,
          message_text: __pending.message_text,
        })
        return
      }

      case 'whitelist':
        await action_whitelist_one(interaction, __dispatch_ctx, {
          user_id    : __pending.user_id,
          user_tag   : __user_tag,
          expire_days: __pending.expire_days,
          user_note  : __pending.user_note,
        })
        return

      case 'mass_whitelist': {
        if (!__pending.role_id || !__pending.role_name || !__pending.member_ids) {
          await interaction.editReply({
            ...component.build_message({
              components: [
                component.container({
                  accent_color: component.accent.danger,
                  components  : [component.text('Pending action lost its role context. Re-run `/mass_whitelist`.')],
                }),
              ],
            }),
          })
          return
        }
        await action_mass_whitelist(interaction, __dispatch_ctx, {
          role_id    : __pending.role_id,
          role_name  : __pending.role_name,
          member_ids : __pending.member_ids,
          expire_days: __pending.expire_days,
          user_note  : __pending.user_note,
        })
        return
      }

      case 'unwhitelist':
        await action_unwhitelist(interaction, __dispatch_ctx, {
          user_id : __pending.user_id,
          user_tag: __user_tag,
        })
        return

      case 'blacklist':
        await action_blacklist(interaction, __dispatch_ctx, {
          user_id    : __pending.user_id,
          user_tag   : __user_tag,
          ban_reason : __pending.ban_reason,
          expire_days: __pending.expire_days,
        })
        return

      case 'unblacklist':
        await action_unblacklist(interaction, __dispatch_ctx, {
          user_id : __pending.user_id,
          user_tag: __user_tag,
        })
        return

      case 'bulk_key': {
        if (!__pending.amount) {
          await interaction.editReply({
            ...component.build_message({
              components: [
                component.container({
                  accent_color: component.accent.danger,
                  components  : [component.text('Pending action lost its amount. Re-run `/bulk_key`.')],
                }),
              ],
            }),
          })
          return
        }
        await action_bulk_key(interaction, __dispatch_ctx, {
          recipient_id: __pending.user_id,
          amount      : __pending.amount,
          expire_days : __pending.expire_days,
          key_note    : __pending.user_note,
          message     : __pending.message_text,
        })
        return
      }

    }

  } catch (err) {
    const msg = error.extract_err_msg(err)
    error.debug_err('PROJECT_PICK_DISPATCH', err)
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            accent_color: component.accent.danger,
            components  : [
              component.text('## Action Failed'),
              component.divider(),
              component.text(`- Error: \`${msg}\``),
            ],
          }),
        ],
      }),
    })
  }

})
