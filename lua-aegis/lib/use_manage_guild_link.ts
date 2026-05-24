'use client'

// - shared hook surfacing the "Manage {guild}" sidebar sub-item when the user is on a Discord guild  - \\
// - manage page. fetches the guild summary lazily; the response is cached server-side so a parallel   - \\
// - fetch from the manage page itself collapses cleanly at the edge.                                  - \\

import { useEffect, useState } from 'react'
import { usePathname }         from 'next/navigation'

export interface manage_guild_link {
  guild_id  : string
  guild_name: string | null   // - null while loading or if the lookup failed; render a placeholder. - \\
  href      : string
}

const __name_cache = new Map<string, string>()

/**
 * @description detect when the route is /integrations/discord/[guild_id] and resolve the guild name
 *   so the sidebar can render a "Manage <name>" sub-item underneath the Discord Bot nav item.
 * @returns {manage_guild_link | null} link descriptor while on a manage page, null elsewhere.
 */
export function useManageGuildLink(): manage_guild_link | null {

  const pathname = usePathname()
  const match    = pathname.match(/^\/integrations\/discord\/([^/]+)/)
  const guild_id = match ? match[1] : null

  const [guild_name, set_guild_name] = useState<string | null>(
    guild_id ? __name_cache.get(guild_id) ?? null : null,
  )

  useEffect(() => {
    if (!guild_id) { set_guild_name(null); return }

    const cached = __name_cache.get(guild_id)
    if (cached) { set_guild_name(cached); return }

    let cancelled = false
    fetch(`/api/v3/integrations/discord/guilds/${guild_id}`, { credentials: 'same-origin' })
      .then(r => r.json())
      .then(json => {
        if (cancelled) return
        const name = json?.data?.guild?.name as string | undefined
        if (name) {
          __name_cache.set(guild_id, name)
          set_guild_name(name)
        }
      })
      .catch(() => null)

    return () => { cancelled = true }
  }, [guild_id])

  if (!guild_id) return null
  return { guild_id, guild_name, href: `/integrations/discord/${guild_id}` }

}
