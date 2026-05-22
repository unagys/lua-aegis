'use client'

// - shared Avatar.Image wrapper that self-heals 404'd Discord CDN URLs. Discord rotates the avatar - \\
// - hash on profile updates, so any cached cdn.discordapp.com URL becomes a permanent 404. on the   - \\
// - first error per mount we hit /api/v3/discord/user/<id>?force_refresh=true (which evicts the     - \\
// - server LRU + writes the fresh URL back to the users table via __reconcile_users_cache), then    - \\
// - swap to the fresh URL. one retry per mount: if the fresh URL also fails, Avatar.Fallback takes   - \\
// - over instead of looping.                                                                          - \\

import { useState, useEffect } from 'react'
import { Avatar }              from '@hui-component/avatar'
import { csrf_fetch }          from '@/lib/utils'

interface discord_avatar_image_props {
  src        : string | null | undefined
  // - when null/undefined we never refetch (e.g. wrapping a Roblox headshot URL). lets callers pass - \\
  // - this through unconditionally without branching their JSX.                                       - \\
  discord_id : string | null | undefined
  alt        : string
  className ?: string
  onLoad    ?: () => void
}

/**
 * @description Avatar.Image that auto-refetches the Discord profile when its src 404s, then swaps
 *   to the fresh URL. server-side force_refresh evicts LRU + reconciles the users-table cache so
 *   the next page render starts from a healed URL too. pass discord_id={null} for non-Discord
 *   sources to disable the refetch path entirely.
 * @param {discord_avatar_image_props} props
 * @returns {JSX.Element}
 */
export function DiscordAvatarImage(props: discord_avatar_image_props) {

  const { src, discord_id, alt, className, onLoad } = props

  const [current_url,   set_current_url]   = useState<string | null>(src ?? null)
  const [refresh_tried, set_refresh_tried] = useState(false)

  // - reset on src change (modal re-opens for a different user, page hydrates from streaming batch)  - \\
  // - so the new URL gets its own one-shot retry budget.                                              - \\
  useEffect(() => {
    set_current_url(src ?? null)
    set_refresh_tried(false)
  }, [src])

  const __on_error = async () => {

    if (refresh_tried) return
    if (!discord_id)   return
    // - skip when there was no real URL to begin with (user has never set a Discord avatar). letting   - \\
    // - the empty/null src reach onError would waste a Discord round-trip just to confirm the absence. - \\
    if (!current_url) return
    set_refresh_tried(true)
    try {
      const __res = await csrf_fetch(`/api/v3/discord/user/${discord_id}?force_refresh=true`)
      if (!__res.ok) return
      const __env = await __res.json() as { success: boolean; data?: { user?: { avatar_url?: string } } }
      const __fresh = __env.success && __env.data?.user?.avatar_url ? __env.data.user.avatar_url : null
      if (__fresh && __fresh !== current_url) set_current_url(__fresh)
    } catch {
      // - silent: Avatar.Fallback handles the broken-image state. - \\
    }

  }

  return (
    <Avatar.Image
      src      ={current_url ?? ''}
      alt      ={alt}
      className={className}
      onLoad   ={onLoad}
      onError  ={__on_error}
    />
  )

}
