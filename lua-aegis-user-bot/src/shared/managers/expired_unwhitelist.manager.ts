import { Client, Guild }                                      from 'discord.js'
import * as aegis                                             from '@integrations/api/lua_aegis.api'
import { get_api_key }                                        from '@managers/guild_config.manager'
import { panels_with_auto_unwhitelist,
         type bot_guild_panel }                               from '@managers/guild_panels.manager'
import { error, log_error }                                   from '@utils'

// - background cleanup for the "Auto Unwhitelist Expired Keys" panel toggle. - \\

interface __group {
  guild_id    : string
  project_uuid: string
  role_ids    : string[]
}

interface __listed_user {
  id        ?: string
  user_key  ?: string
  discord_id?: string | null
  key_expire?: number | null
}

type __user_key = Awaited<ReturnType<typeof aegis.user_keys>>[number]

const __interval_ms             = 5 * 60 * 1000
const __page_limit              = 500
const __max_pages_per_project   = 10
const __max_deletes_per_project = 100

let __timer : ReturnType<typeof setInterval> | null = null
let __running                                  = false

const __scan_offsets = new Map<string, number>()

function __group_key(guild_id: string, project_uuid: string): string {

  return `${guild_id}:${project_uuid}`

}

function __is_expired(row: __listed_user, now_s: number): boolean {

  return typeof row.user_key === 'string'
    && row.user_key.length > 0
    && typeof row.key_expire === 'number'
    && Number.isFinite(row.key_expire)
    && row.key_expire <= now_s

}

interface __guild_work {
  guild_id     : string
  groups       : __group[]
  role_projects: Map<string, string[]>   // - buyer_role_id → project_uuids that grant it (this guild) - \\
}

function __build_guild_work(panels: bot_guild_panel[]): __guild_work[] {

  const __work   = new Map<string, __guild_work>()
  const __groups = new Map<string, __group>()   // - keyed guild:project, shared into work.groups - \\

  for (const __panel of panels) {
    if (!__panel.project_uuid) continue

    const __hit = __work.get(__panel.guild_id) ?? {
      guild_id     : __panel.guild_id,
      groups       : [],
      role_projects: new Map<string, string[]>(),
    }
    __work.set(__panel.guild_id, __hit)

    // - per-project scan/delete unit, deduped across panels of the same project - \\
    const __gkey  = __group_key(__panel.guild_id, __panel.project_uuid)
    let   __group = __groups.get(__gkey)
    if (!__group) {
      __group = { guild_id: __panel.guild_id, project_uuid: __panel.project_uuid, role_ids: [] }
      __groups.set(__gkey, __group)
      __hit.groups.push(__group)
    }

    if (__panel.buyer_role_id) {
      if (!__group.role_ids.includes(__panel.buyer_role_id)) {
        __group.role_ids.push(__panel.buyer_role_id)
      }

      // - which projects in this guild also grant this buyer role - \\
      const __projects = __hit.role_projects.get(__panel.buyer_role_id) ?? []
      if (!__projects.includes(__panel.project_uuid)) {
        __projects.push(__panel.project_uuid)
      }
      __hit.role_projects.set(__panel.buyer_role_id, __projects)
    }
  }

  return Array.from(__work.values())

}

async function __scan_expired(api_key: string, group: __group): Promise<__listed_user[]> {

  const __key     = __group_key(group.guild_id, group.project_uuid)
  const __now_s   = Math.floor(Date.now() / 1000)
  const __expired : __listed_user[] = []

  let __next_offset: number | null = __scan_offsets.get(__key) ?? 0

  for (let __page = 0; __page < __max_pages_per_project && __next_offset !== null; __page++) {
    const __page_offset = __next_offset
    const __res         = await aegis.users_list(api_key, group.project_uuid, {
      limit : __page_limit,
      offset: __page_offset,
    })
    const __rows = (__res.users ?? []) as __listed_user[]

    let __delete_limit_hit = false
    for (const __row of __rows) {
      if (!__is_expired(__row, __now_s)) continue
      if (__expired.length < __max_deletes_per_project) {
        __expired.push(__row)
      } else {
        __delete_limit_hit = true
      }
    }

    if (__delete_limit_hit) {
      __next_offset = __page_offset
      break
    }

    __next_offset = typeof __res.next_offset === 'number' ? __res.next_offset : null
  }

  __scan_offsets.set(__key, __next_offset ?? 0)
  return __expired

}

async function __fetch_guild(client: Client, guild_id: string): Promise<Guild | null> {

  return client.guilds.fetch(guild_id).then(g => g, () => null)

}

async function __remove_roles(

  client  : Client,
  guild_id: string,
  removals: Map<string, Set<string>>,

): Promise<void> {

  if (removals.size === 0) return

  const __guild = await __fetch_guild(client, guild_id)
  if (!__guild) return

  for (const [__user_id, __role_ids] of removals) {
    if (__role_ids.size === 0) continue

    const __member = await __guild.members.fetch(__user_id).then(m => m, () => null)
    if (!__member) continue

    for (const __role_id of __role_ids) {
      if (!__member.roles.cache.has(__role_id)) continue

      try {
        await __member.roles.remove(__role_id, 'lua-aegis: auto-unwhitelist expired key')
      } catch (err) {
        error.debug_err('EXPIRED_UNWHITELIST_ROLE_REMOVE', err)
        log_error(client, err as Error, 'EXPIRED_UNWHITELIST_ROLE_REMOVE', {
          guild_id,
          user_id : __user_id,
          role_id : __role_id,
        }).catch(() => {})
      }
    }
  }

}

function __has_active_key(keys: __user_key[], now_s: number): boolean {

  return keys.some(k =>
    k.status !== 'banned'
    && (k.key_expire == null || k.key_expire > now_s),
  )

}

async function __has_active_key_in_projects(

  client       : Client,
  api_key      : string,
  guild_id     : string,
  project_uuids: string[],
  discord_id   : string,
  memo         : Map<string, boolean>,

): Promise<boolean> {

  const __now_s = Math.floor(Date.now() / 1000)

  for (const __project_uuid of project_uuids) {
    const __memo_key = `${__project_uuid}:${discord_id}`
    let   __active   = memo.get(__memo_key)

    if (__active === undefined) {
      try {
        const __keys = await aegis.user_keys(api_key, __project_uuid, discord_id)
        __active     = __has_active_key(__keys, __now_s)
      } catch (err) {
        error.debug_err('EXPIRED_UNWHITELIST_KEYS_CHECK', err)
        log_error(client, err as Error, 'EXPIRED_UNWHITELIST_KEYS_CHECK', {
          guild_id,
          project_id: __project_uuid,
          user_id   : discord_id,
        }).catch(() => {})
        // - on lookup failure assume active so we never strip a role on uncertain data - \\
        __active = true
      }
      memo.set(__memo_key, __active)
    }

    if (__active) return true
  }

  return false

}

async function __cleanup_guild(client: Client, work: __guild_work): Promise<void> {

  let __api_key: string | null
  try {
    __api_key = await get_api_key(work.guild_id)
  } catch (err) {
    error.debug_err('EXPIRED_UNWHITELIST_API_KEY', err)
    log_error(client, err as Error, 'EXPIRED_UNWHITELIST_API_KEY', {
      guild_id: work.guild_id,
    }).catch(() => {})
    return
  }
  if (!__api_key) return

  // - discord_id → buyer roles whose project just lost an expired key (removal candidates) - \\
  const __candidates = new Map<string, Set<string>>()

  for (const __group of work.groups) {
    let __expired: __listed_user[]
    try {
      __expired = await __scan_expired(__api_key, __group)
    } catch (err) {
      error.debug_err('EXPIRED_UNWHITELIST_SCAN', err)
      log_error(client, err as Error, 'EXPIRED_UNWHITELIST_SCAN', {
        guild_id  : __group.guild_id,
        project_id: __group.project_uuid,
      }).catch(() => {})
      continue
    }

    let __deleted = 0
    for (const __row of __expired) {
      if (!__row.user_key) continue

      try {
        await aegis.users_delete_v3(__api_key, __group.project_uuid, { script_key: __row.user_key })
        __deleted += 1
        if (typeof __row.discord_id === 'string' && __row.discord_id.length > 0) {
          const __roles = __candidates.get(__row.discord_id) ?? new Set<string>()
          for (const __role_id of __group.role_ids) __roles.add(__role_id)
          __candidates.set(__row.discord_id, __roles)
        }
      } catch (err) {
        error.debug_err('EXPIRED_UNWHITELIST_DELETE', err)
        log_error(client, err as Error, 'EXPIRED_UNWHITELIST_DELETE', {
          guild_id  : __group.guild_id,
          project_id: __group.project_uuid,
          user_id   : __row.id,
        }).catch(() => {})
      }
    }

    if (__deleted > 0) {
      __scan_offsets.set(__group_key(__group.guild_id, __group.project_uuid), 0)
      console.log(`[ - EXPIRED UNWHITELIST - ] removed ${__deleted} expired key(s) from ${__group.project_uuid}`)
    }
  }

  if (__candidates.size === 0) return

  // - strip a buyer role only when the user has no active key in ANY project that grants it - \\
  const __memo     = new Map<string, boolean>()
  const __removals = new Map<string, Set<string>>()

  for (const [__discord_id, __role_ids] of __candidates) {
    for (const __role_id of __role_ids) {
      const __projects = work.role_projects.get(__role_id) ?? []
      const __active   = await __has_active_key_in_projects(client, __api_key, work.guild_id, __projects, __discord_id, __memo)
      if (__active) continue

      const __set = __removals.get(__discord_id) ?? new Set<string>()
      __set.add(__role_id)
      __removals.set(__discord_id, __set)
    }
  }

  await __remove_roles(client, work.guild_id, __removals)

}

async function __run_cleanup(client: Client): Promise<void> {

  if (__running) return
  __running = true

  try {
    const __panels = await panels_with_auto_unwhitelist()
    const __work   = __build_guild_work(__panels)

    for (const __guild_work of __work) {
      await __cleanup_guild(client, __guild_work)
    }
  } catch (err) {
    error.debug_err('EXPIRED_UNWHITELIST_RUN', err)
    log_error(client, err as Error, 'EXPIRED_UNWHITELIST_RUN').catch(() => {})
  } finally {
    __running = false
  }

}

/**
 * @description start the expired-key cleanup loop once the Discord client is ready.
 * @param {Client} client
 * @returns {void}
 */
export function start_expired_unwhitelist_manager(client: Client): void {

  if (__timer) return

  __timer = setInterval(() => {
    void __run_cleanup(client)
  }, __interval_ms)

  void __run_cleanup(client)
  console.log('[ - EXPIRED UNWHITELIST - ] scheduler started')

}

/**
 * @description stop the expired-key cleanup loop during graceful shutdown.
 * @returns {void}
 */
export function stop_expired_unwhitelist_manager(): void {

  if (!__timer) return
  clearInterval(__timer)
  __timer = null

}
