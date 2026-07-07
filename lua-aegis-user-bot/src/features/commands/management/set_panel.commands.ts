import {
  ChannelType,
  ChatInputCommandInteraction,
  MessageFlags,
  Role,
  SlashCommandBuilder,
  TextChannel,
  Attachment,
}                                                            from 'discord.js'
import { Command }                                            from '@type/command'
import { component, error, log_error }                        from '@utils'
import { has_administrator, resolve_account }                  from '@utils/permissions'
import { stash_panel_setup }                                  from '@utils/panel_setup_pending'
import * as aegis                                             from '@integrations/api/lua_aegis.api'

// - /set_panel — bind a project to a channel-rooted panel (loader + buyer/manager roles + custom    - \\
// -  title/desc). three-step flow:                                                                    - \\
// -    1. slash submits → ManageGuild gate, attachment download + UTF-8 + size cap, stash pending,    - \\
// -        render Setup Project picker.                                                                - \\
// -    2. setup_project_pick.select-menu → patch pending with project_uuid, open the customize modal. - \\
// -    3. panel_customize.modal → INSERT bot_guild_panels, post panel message, patch message_id.       - \\

const __max_loader_bytes = 64 * 1024  // - 64KB cap. tame source files; rejects pasted-binary mistakes. -\\
const __fetch_timeout_ms = 10_000

/**
 * @description decode with the given label; null if bytes don't fit (fatal) or the label is
 *   unsupported by this ICU build. keeps __decode_loader_source flat.
 * @param {Buffer} buf - raw bytes
 * @param {string} label - WHATWG encoding label (e.g. 'utf-8', 'windows-1252')
 * @param {boolean} fatal - reject on any ill-formed sequence
 * @returns {string | null}
 */
function __try_decode(buf: Buffer, label: string, fatal: boolean): string | null {

  try {
    return new TextDecoder(label, { fatal }).decode(buf)
  } catch {
    return null
  }

}

/**
 * @description decode an uploaded loader buffer to source text. accepts what editors actually
 *   emit — UTF-8 (+BOM), UTF-16 LE/BE, and legacy Windows "ANSI" (Windows-1252) — all re-encoded
 *   to UTF-8. only compiled Lua bytecode is rejected. widens the dashboard's lenient decode so a
 *   file that uploads there uploads here too.
 * @param {Buffer} buf - raw attachment bytes
 * @returns {string} decoded, BOM-stripped source text
 */
function __decode_loader_source(buf: Buffer): string {

  // - compiled Lua bytecode starts with 0x1B — we only serve plain source. -\\
  if (buf.length > 0 && buf[0] === 0x1B) {
    throw new Error('loader file is compiled Lua bytecode — upload plain Lua / Luau source instead')
  }

  // - UTF-16 from "Unicode"/"Unicode big endian" saves (e.g. Notepad): FF FE = LE, FE FF = BE. -\\
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) {
    return new TextDecoder('utf-16le').decode(buf).replace(/^\uFEFF/, '')
  }
  if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) {
    return new TextDecoder('utf-16be').decode(buf).replace(/^\uFEFF/, '')
  }

  // - clean UTF-8 is the happy path; strict so we don't mis-tag a real ANSI file as UTF-8. -\\
  const __utf8 = __try_decode(buf, 'utf-8', true)
  if (__utf8 !== null) return __utf8.replace(/^\uFEFF/, '')

  // - not UTF-8 / not UTF-16 -> legacy Windows "ANSI" (Windows-1252). total mapping, never fails; -\\
  // - re-encoded as UTF-8 on return. latin1 backstops ICU builds without the 1252 label.          -\\
  const __ansi = __try_decode(buf, 'windows-1252', false) ?? buf.toString('latin1')
  return __ansi.replace(/^\uFEFF/, '')

}

/**
 * @description fetch an attachment URL with a hard timeout. throws on non-2xx, > __max_loader_bytes,
 *   or undecodable content. returns the decoded source text.
 * @param {Attachment} attachment
 * @returns {Promise<string>}
 */
async function __download_loader(attachment: Attachment): Promise<string> {

  if (typeof attachment.size === 'number' && attachment.size > __max_loader_bytes) {
    throw new Error(`loader file too large (${attachment.size} bytes; max ${__max_loader_bytes})`)
  }

  const __ctrl = new AbortController()
  const __t    = setTimeout(() => __ctrl.abort(), __fetch_timeout_ms)
  let __res: Response
  try {
    __res = await fetch(attachment.url, { signal: __ctrl.signal })
  } finally {
    clearTimeout(__t)
  }

  if (!__res.ok) throw new Error(`attachment fetch failed: HTTP ${__res.status}`)

  const __buf = Buffer.from(await __res.arrayBuffer())
  if (__buf.length > __max_loader_bytes) {
    throw new Error(`loader file too large (${__buf.length} bytes; max ${__max_loader_bytes})`)
  }

  // - decode: handles UTF-16/BOM, rejects bytecode, throws on genuine binary. -\\
  return __decode_loader_source(__buf)

}

export const command: Command = {

  data: new SlashCommandBuilder()
    .setName('set_panel')
    .setDescription('Register a project as a buyer-facing panel in this server')
    .setDMPermission(false)
    .addChannelOption(opt =>
      opt
        .setName('channel')
        .setDescription('Channel where the panel message will be posted')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(true),
    )
    .addRoleOption(opt =>
      opt
        .setName('manager_role')
        .setDescription('Role that can run /whitelist, /view_session, etc. for this panel\'s project')
        .setRequired(true),
    )
    .addRoleOption(opt =>
      opt
        .setName('buyer_role')
        .setDescription('Role assigned by the panel\'s "Get Role" button to redeemed buyers')
        .setRequired(true),
    )
    .addAttachmentOption(opt =>
      opt
        .setName('loader_file')
        .setDescription('Lua loader source — served by the "Get Script" button (max 64KB)')
        .setRequired(true),
    ),

  execute: async (interaction: ChatInputCommandInteraction): Promise<void> => {

    await interaction.deferReply({ flags: MessageFlags.Ephemeral })

    if (!has_administrator(interaction)) {
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.danger,
              components  : [component.text('You need the **Administrator** permission to run /set_panel.')],
            }),
          ],
        }),
      })
      return
    }

    // - spec-aligned not-logged-in failure: override the generic resolve_account response with the   -\\
    // -  /set_panel-specific "Failed to Create Panel" copy. other resolve_account branches (e.g.,    -\\
    // -  decryption failure on api_key_ciphertext) also surface here, but the user-facing fix is the  -\\
    // -  same: rerun /login.                                                                          -\\
    const acct = await resolve_account(interaction)
    if (!acct.ok) {
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              components: [component.text('## Failed to Create Panel!\nLooks like you\'re not logged in yet. Run `/login` first!')],
            }),
          ],
        }),
      })
      return
    }

    const __channel       = interaction.options.getChannel('channel', true) as TextChannel
    const __manager_role  = interaction.options.getRole('manager_role', true) as Role
    const __buyer_role    = interaction.options.getRole('buyer_role',   true) as Role
    const __loader_attach = interaction.options.getAttachment('loader_file', true)

    // - download + validate the loader source up-front so we don't stash junk into the pending cache. -\\
    let __loader_text: string
    try {
      __loader_text = await __download_loader(__loader_attach)
    } catch (err) {
      const msg = error.extract_err_msg(err)
      error.debug_err('SET_PANEL_LOADER', err)
      log_error(interaction.client, err as Error, 'SET_PANEL_LOADER', {
        user_id : interaction.user.id,
        guild_id: interaction.guildId,
      }).catch(() => {})
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.danger,
              components  : [
                component.text('## Loader Rejected'),
                component.divider(),
                component.text(`- Error: \`${msg}\``),
              ],
            }),
          ],
        }),
      })
      return
    }

    // - fetch the bound account's projects so the user can pick which one this panel manages. -\\
    let __projects: { uuid: string; name: string }[]
    try {
      const r    = await aegis.me_projects(acct.api_key)
      __projects = (r.projects ?? []).map(p => ({ uuid: p.uuid, name: p.name || 'Untitled Project' }))
    } catch (err) {
      const msg = error.extract_err_msg(err)
      error.debug_err('SET_PANEL_ME_PROJECTS', err)
      log_error(interaction.client, err as Error, 'SET_PANEL_ME_PROJECTS', {
        user_id : interaction.user.id,
        guild_id: interaction.guildId,
      }).catch(() => {})
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.danger,
              components  : [
                component.text('## Could Not List Projects'),
                component.divider(),
                component.text(`- Error: \`${msg}\``),
                component.text('Confirm `/login` is still valid (the API key may have been revoked).'),
              ],
            }),
          ],
        }),
      })
      return
    }

    if (__projects.length === 0) {
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.warning,
              components  : [
                component.text('## No Projects'),
                component.divider(),
                component.text('The account linked to this server has no projects yet. Create one on the dashboard, then re-run `/set_panel`.'),
              ],
            }),
          ],
        }),
      })
      return
    }

    // - stash everything keyed by nonce. setup_project picker reads the nonce from custom_id, then    -\\
    // -  the panel_customize modal pops the same nonce on submit and writes the bot_guild_panels row. -\\
    let __nonce: string
    try {
      __nonce = await stash_panel_setup({
        invoker_id         : interaction.user.id,
        guild_id           : acct.guild_id,
        channel_id         : __channel.id,
        manager_role_id    : __manager_role.id,
        buyer_role_id      : __buyer_role.id,
        loader_script_text : __loader_text,
      })
    } catch (err) {
      error.debug_err('SET_PANEL_PENDING_STASH', err)
      log_error(interaction.client, err as Error, 'SET_PANEL_PENDING_STASH', {
        user_id : interaction.user.id,
        guild_id: interaction.guildId,
      }).catch(() => {})
      await interaction.editReply({
        ...component.build_message({
          components: [
            component.container({
              accent_color: component.accent.danger,
              components  : [
                component.text('## Panel Setup Failed'),
                component.divider(),
                component.text('Could not save this setup session. Try again in a minute or contact support.'),
              ],
            }),
          ],
        }),
      })
      return
    }

    // - render the Setup Project picker inline. project_picker_render hard-codes the `project_pick:`  -\\
    // -  custom_id prefix used by the slash-command flow; the /set_panel flow uses its own              -\\
    // -  `setup_project:<nonce>` handler so we build the picker message directly here.                   -\\
    await interaction.editReply({
      ...component.build_message({
        components: [
          component.container({
            components: [
              component.text('## Setup Project'),
              component.text('Bind a project for this panel (Whitelist, Get Script, Reset HWID, etc.).\n\nPanel will get data from the selected project.'),
            ],
          }),
          component.container({
            components: [
              component.select_menu(
                `setup_project:${__nonce}`,
                'Select project',
                __projects.slice(0, 25).map(p => ({
                  label      : p.name.slice(0, 100),
                  value      : p.uuid,
                  description: `Project ID: ${p.uuid.slice(0, 12)}…`.slice(0, 100),
                })),
              ),
            ],
          }),
        ],
      }),
    })

  },

}
