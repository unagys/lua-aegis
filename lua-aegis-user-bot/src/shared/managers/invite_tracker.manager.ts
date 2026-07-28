import { Client, Guild, GuildMember, Invite } from 'discord.js'
import { get_supabase }                        from '@integrations/db/supabase'
import { get_api_key }                         from '@managers/guild_config.manager'
import * as aegis                              from '@integrations/api/lua_aegis.api'

// - invite tracker (invite rewards). caches each guild's invite-use counts so a guildMemberAdd can be   - \\
// -  diffed to the exact code the new member used. that code is POSTed to lua-aegis, which resolves the  - \\
// -  inviter from invite_links and applies the reward. FAIL-CLOSED: if the bot can't read a guild's      - \\
// -  invites (no Manage Server), that guild is skipped entirely — never a wrong attribution.             - \\

// - guild_id → (invite_code → uses). the source of truth we diff against on each join. - \\
const __uses = new Map<string, Map<string, number>>()

// - guilds we've warned about (missing Manage Server) so the log isn't spammed on every join. - \\
const __warned = new Set<string>()

/**
 * @description snapshot a guild's current invite-use counts into the cache. returns false (fail-closed)
 *   when the bot can't read invites — the guild is dropped from the cache so joins there are ignored.
 * @param {Guild} guild
 * @returns {Promise<boolean>}
 */
async function __snapshot(guild: Guild): Promise<boolean> {

  try {
    const invites = await guild.invites.fetch()
    const map     = new Map<string, number>()
    invites.forEach(inv => map.set(inv.code, inv.uses ?? 0))
    __uses.set(guild.id, map)
    __warned.delete(guild.id)
    return true
  } catch {
    __uses.delete(guild.id)
    if (!__warned.has(guild.id)) {
      __warned.add(guild.id)
      console.log(`[ - INVITE_TRACKER - ] cannot read invites for guild ${guild.id} — grant Manage Server to enable invite rewards`)
    }
    return false
  }

}

/**
 * @description resolve the lua-aegis project_uuid bound to a guild (set on /set_panel). null when unbound.
 * @param {string} guild_id
 * @returns {Promise<string | null>}
 */
async function __project_uuid(guild_id: string): Promise<string | null> {

  const { data, error } = await get_supabase()
    .from('bot_guild_configs')
    .select('project_uuid')
    .eq('guild_id', guild_id)
    .maybeSingle()
  if (error) return null
  return (data as { project_uuid?: string | null } | null)?.project_uuid ?? null

}

/**
 * @description on a member join, diff live invite uses against the cache to find the code that grew by
 *   one, then POST the attribution. fail-closed on every uncertainty (can't read invites, ambiguous
 *   diff, unbound guild) so we never credit the wrong inviter.
 * @param {GuildMember} member
 * @returns {Promise<void>}
 */
async function __on_join(member: GuildMember): Promise<void> {

  const guild = member.guild
  const before = __uses.get(guild.id)

  let after: Map<string, number>
  try {
    const invites = await guild.invites.fetch()
    after = new Map<string, number>()
    invites.forEach(inv => after.set(inv.code, inv.uses ?? 0))
  } catch {
    if (!__warned.has(guild.id)) {
      __warned.add(guild.id)
      console.log(`[ - INVITE_TRACKER - ] cannot read invites for guild ${guild.id} — grant Manage Server to enable invite rewards`)
    }
    return
  }

  // - always refresh the cache to the latest counts before returning, so the next join diffs correctly. - \\
  const __commit = () => __uses.set(guild.id, after)

  if (!before) { __commit(); return }

  // - the used code is the single invite whose uses incremented. more than one candidate → ambiguous,   - \\
  // -  skip rather than guess.                                                                            - \\
  const grown: string[] = []
  after.forEach((uses, code) => {
    if (uses > (before.get(code) ?? 0)) grown.push(code)
  })

  __commit()

  if (grown.length !== 1) return
  const used_code = grown[0]

  const project_uuid = await __project_uuid(guild.id).catch(() => null)
  if (!project_uuid) return

  const api_key = await get_api_key(guild.id).catch(() => null)
  if (!api_key) return

  await aegis.attribute_invite(api_key, project_uuid, {
    invitee_discord_id: member.id,
    invite_code       : used_code,
  }).catch(() => undefined)

}

/**
 * @description wire the invite-tracking listeners and warm the cache for every guild the bot is in.
 *   idempotent-ish: call once at startup (after ready).
 * @param {Client} client
 * @returns {void}
 */
export function init_invite_tracker(client: Client): void {

  void Promise.all(client.guilds.cache.map(g => __snapshot(g))).catch(() => undefined)

  client.on('inviteCreate', (invite: Invite) => {
    if (!invite.guild) return
    const map = __uses.get(invite.guild.id) ?? new Map<string, number>()
    map.set(invite.code, invite.uses ?? 0)
    __uses.set(invite.guild.id, map)
  })

  client.on('inviteDelete', (invite: Invite) => {
    if (!invite.guild) return
    __uses.get(invite.guild.id)?.delete(invite.code)
  })

  client.on('guildCreate', (guild: Guild) => { void __snapshot(guild) })

  client.on('guildMemberAdd', (member: GuildMember) => { void __on_join(member) })

}
