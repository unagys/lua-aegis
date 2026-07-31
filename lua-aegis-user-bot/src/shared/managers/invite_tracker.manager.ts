import { Client, Guild, GuildBan, GuildMember, Invite, PartialGuildMember } from 'discord.js'
import { get_supabase }                        from '@integrations/db/supabase'
import { get_api_key }                         from '@managers/guild_config.manager'
import * as aegis                              from '@integrations/api/lua_aegis.api'
import { log_error }                           from '@utils'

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
 * @param {Client} client
 * @param {Guild} guild
 * @returns {Promise<boolean>}
 */
async function __snapshot(client: Client, guild: Guild): Promise<boolean> {

  try {
    const invites = await guild.invites.fetch()
    const map     = new Map<string, number>()
    invites.forEach(inv => map.set(inv.code, inv.uses ?? 0))
    __uses.set(guild.id, map)
    __warned.delete(guild.id)
    return true
  } catch (err) {
    __uses.delete(guild.id)
    if (!__warned.has(guild.id)) {
      __warned.add(guild.id)
      console.log(`[ - INVITE_TRACKER - ] cannot read invites for guild ${guild.id} — grant Manage Server to enable invite rewards`)
    }
    log_error(client, err as Error, 'INVITE_TRACKER_SNAPSHOT', {
      guild_id: guild.id,
    }).catch(() => {})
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
 * @param {Client} client
 * @param {GuildMember} member
 * @returns {Promise<void>}
 */
async function __on_join(client: Client, member: GuildMember): Promise<void> {

  const guild = member.guild
  const before = __uses.get(guild.id)

  let after: Map<string, number>
  try {
    const invites = await guild.invites.fetch()
    after = new Map<string, number>()
    invites.forEach(inv => after.set(inv.code, inv.uses ?? 0))
  } catch (err) {
    if (!__warned.has(guild.id)) {
      __warned.add(guild.id)
      console.log(`[ - INVITE_TRACKER - ] cannot read invites for guild ${guild.id} — grant Manage Server to enable invite rewards`)
    }
    log_error(client, err as Error, 'INVITE_TRACKER_JOIN_FETCH', {
      guild_id: guild.id,
      user_id : member.id,
    }).catch(() => {})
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

  const project_uuid = await __project_uuid(guild.id).catch(err => {
    log_error(client, err as Error, 'INVITE_TRACKER_JOIN_PROJECT', {
      guild_id: guild.id,
      user_id : member.id,
    }).catch(() => {})
    return null
  })
  if (!project_uuid) return

  const api_key = await get_api_key(guild.id).catch(err => {
    log_error(client, err as Error, 'INVITE_TRACKER_JOIN_API_KEY', {
      guild_id: guild.id,
      user_id : member.id,
    }).catch(() => {})
    return null
  })
  if (!api_key) return

  await aegis.attribute_invite(api_key, project_uuid, {
    invitee_discord_id: member.id,
    invite_code       : used_code,
  }).catch(err => {
    log_error(client, err as Error, 'INVITE_TRACKER_ATTRIBUTE', {
      guild_id  : guild.id,
      project_id: project_uuid,
      user_id   : member.id,
    }).catch(() => {})
  })

}

/**
 * @description report that an invited member left or was banned so the server can reverse the
 *   attribution and claw the inviter's reward back. best-effort and idempotent server-side — a
 *   duplicate Discord event is harmless, and a failure just leaves the reward standing.
 * @param {Client} client
 * @param {string} guild_id
 * @param {string} user_id
 * @param {'left_guild' | 'banned'} reason
 * @returns {Promise<void>}
 */
async function __on_depart(

  client  : Client,
  guild_id: string,
  user_id : string,
  reason  : 'left_guild' | 'banned',

): Promise<void> {

  const project_uuid = await __project_uuid(guild_id).catch(err => {
    log_error(client, err as Error, 'INVITE_TRACKER_DEPART_PROJECT', {
      guild_id,
      user_id,
    }).catch(() => {})
    return null
  })
  if (!project_uuid) return

  const api_key = await get_api_key(guild_id).catch(err => {
    log_error(client, err as Error, 'INVITE_TRACKER_DEPART_API_KEY', {
      guild_id,
      user_id,
    }).catch(() => {})
    return null
  })
  if (!api_key) return

  await aegis.reverse_invite(api_key, project_uuid, {
    invitee_discord_id: user_id,
    reason,
  }).catch(err => {
    log_error(client, err as Error, 'INVITE_TRACKER_REVERSE', {
      guild_id,
      project_id: project_uuid,
      user_id,
    }).catch(() => {})
  })

}

/**
 * @description wire the invite-tracking listeners and warm the cache for every guild the bot is in.
 *   idempotent-ish: call once at startup (after ready).
 * @param {Client} client
 * @returns {void}
 */
export function init_invite_tracker(client: Client): void {

  void client.guilds.fetch()
    .then(guilds => Promise.all(guilds.map(guild => guild.fetch().then(fetched => __snapshot(client, fetched)))))
    .catch(err => {
      log_error(client, err as Error, 'INVITE_TRACKER_WARM').catch(() => {})
    })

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

  client.on('guildCreate', (guild: Guild) => { void __snapshot(client, guild) })

  client.on('guildMemberAdd', (member: GuildMember) => { void __on_join(client, member) })

  // - Reverse immature rewards when the invited account leaves or gets banned. - \\
  client.on('guildMemberRemove', (member: GuildMember | PartialGuildMember) => {
    void __on_depart(client, member.guild.id, member.id, 'left_guild')
  })

  client.on('guildBanAdd', (ban: GuildBan) => {
    void __on_depart(client, ban.guild.id, ban.user.id, 'banned')
  })

}
