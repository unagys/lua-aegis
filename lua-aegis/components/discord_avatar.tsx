'use client'

// - shared Avatar.Image wrapper + queue that self-heals 404'd Discord CDN URLs. Discord rotates the - \\
// - avatar hash on profile updates, so any cached cdn.discordapp.com URL becomes a permanent 404.   - \\
// - on the first error per mount we ask request_discord_avatar_refresh(id) for a fresh URL. that      - \\
// - helper coalesces concurrent callers via a 250ms debounce window into a SINGLE batched POST to     - \\
// - /api/v3/discord/user/details?force_refresh=true — so 30 simultaneous 404s on /users page cost     - \\
// - 1 HTTP round trip + ~30 charges to the per-account 300/5min batch-miss budget instead of 30        - \\
// - sequential single-endpoint calls against the tighter 60/5min single budget. a 10min per-id         - \\
// - cooldown caps repeat refetches that would just return the same fresh URL (server-side LRU 24h     - \\
// - keeps the result hot anyway).                                                                       - \\

import { useState, useEffect } from 'react'
import { Avatar }              from '@hui-component/avatar'
import { csrf_fetch }          from '@/lib/utils'

// - chunk-hash epoch: forces Turbopack to regenerate this shared chunk's hash. bump when deploy-race - \\
// - 404 poisons browser cache for this chunk. see incident 2026-05-22.                                - \\
const __chunk_epoch = 2

// !!! SHARED REFRESH QUEUE !!! \\

// - debounce window: short enough that a single render's worth of onError fires coalesce, long       - \\
// - enough to capture follow-up scrolls / hover interactions that surface more broken avatars.         - \\
const __debounce_ms          = 250
// - per-id cooldown: skip force_refresh when we already asked for this id recently. server-side LRU   - \\
// - holds the result for 24h, so re-asking within 10min is wasted work — the answer will not change.   - \\
const __cooldown_ms          = 10 * 60_000
// - hard cap on the cooldown map so stale entries don't grow unbounded for an always-open dashboard.   - \\
const __cooldown_cap         = 10_000

type __resolve_cb = (fresh_url: string | null) => void

const __recent_refresh : Map<string, number>             = new Map()
const __pending_ids    : Set<string>                     = new Set()
const __pending_cbs    : Map<string, Set<__resolve_cb>>  = new Map()
let   __debounce_timer : ReturnType<typeof setTimeout> | null = null

function __remember_refresh(id: string): void {

  if (__recent_refresh.size >= __cooldown_cap) {
    const __oldest = __recent_refresh.keys().next().value
    if (__oldest !== undefined) __recent_refresh.delete(__oldest)
  }
  __recent_refresh.set(id, Date.now())

}

/**
 * @description ask the server for a fresh Discord avatar URL for this id. concurrent callers for
 *   the same (or any) id within the 250ms debounce window share ONE outbound POST to the batch
 *   endpoint with force_refresh=true. 10min per-id cooldown short-circuits repeat asks with null
 *   so the caller falls through to its own fallback path (Avatar.Fallback skeleton / letter chip).
 * @param {string} discord_id - Discord snowflake (17-20 digits)
 * @returns {Promise<string | null>} fresh avatar_url, or null on cooldown / failure / cancel
 */
export function request_discord_avatar_refresh(discord_id: string): Promise<string | null> {

  return new Promise(resolve => {

    const __last = __recent_refresh.get(discord_id) ?? 0
    if (Date.now() - __last < __cooldown_ms) {
      resolve(null)
      return
    }

    __pending_ids.add(discord_id)
    const __set = __pending_cbs.get(discord_id) ?? new Set<__resolve_cb>()
    __set.add(resolve)
    __pending_cbs.set(discord_id, __set)

    if (__debounce_timer === null) {
      __debounce_timer = setTimeout(__flush_refresh_queue, __debounce_ms)
    }

  })

}

/**
 * @description drain the pending queue with a single batched POST. NDJSON stream is parsed line-by-
 *   line and per-id callbacks are fired as their result arrives, so a slow Discord miss for id A
 *   doesn't hold back the cache-resolved id B in the same batch.
 * @returns {Promise<void>}
 */
async function __flush_refresh_queue(): Promise<void> {

  __debounce_timer = null

  const __ids = Array.from(__pending_ids)
  if (__ids.length === 0) return

  // - snapshot + clear pending state BEFORE the network call so any onError that fires while this    - \\
  // - flush is in flight starts a NEW batch (its own debounce timer) instead of attaching to this   - \\
  // - already-departed one.                                                                          - \\
  const __cbs_snapshot = new Map<string, Set<__resolve_cb>>()
  for (const [id, set] of __pending_cbs) __cbs_snapshot.set(id, set)
  __pending_ids.clear()
  __pending_cbs.clear()

  for (const id of __ids) __remember_refresh(id)

  const __resolve_id = (id: string, url: string | null) => {
    const __cbs = __cbs_snapshot.get(id)
    if (!__cbs) return
    for (const cb of __cbs) { try { cb(url) } catch { /* caller crashed; don't poison the loop */ } }
    __cbs_snapshot.delete(id)
  }

  try {

    const __res = await csrf_fetch('/api/v3/discord/user/details?force_refresh=true', {
      method : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body   : JSON.stringify({ ids: __ids }),
    })

    if (!__res.ok || !__res.body) {
      __ids.forEach(id => __resolve_id(id, null))
      return
    }

    const __reader  = __res.body.getReader()
    const __decoder = new TextDecoder()
    let   __buffer  = ''

    while (true) {
      const { value, done } = await __reader.read()
      if (done) break
      __buffer += __decoder.decode(value, { stream: true })

      let __nl: number
      while ((__nl = __buffer.indexOf('\n')) >= 0) {
        const __line = __buffer.slice(0, __nl).trim()
        __buffer     = __buffer.slice(__nl + 1)
        if (!__line) continue
        __consume_line(__line, __resolve_id)
      }
    }
    // - tail: server sometimes ends the stream without a trailing newline. - \\
    const __tail = __buffer.trim()
    if (__tail) __consume_line(__tail, __resolve_id)

    // - any id the stream never mentioned: resolve null so the caller's promise doesn't hang. - \\
    for (const cbs of __cbs_snapshot.values()) {
      for (const cb of cbs) { try { cb(null) } catch { /* see above */ } }
    }

  } catch {
    // - network / abort / parse error: fail every outstanding callback with null. - \\
    for (const cbs of __cbs_snapshot.values()) {
      for (const cb of cbs) { try { cb(null) } catch { /* see above */ } }
    }
  }

}

/**
 * @description parse one NDJSON line and dispatch the result to the right callbacks. invalid lines
 *   are skipped silently — the server's error envelope is per-id, so a malformed line just means
 *   "no info" for whatever ids that line was supposed to cover.
 * @param {string} line - one JSON object line from the streamed response
 * @param {(id: string, url: string | null) => void} resolve_id - callback dispatcher
 */
function __consume_line(line: string, resolve_id: (id: string, url: string | null) => void): void {

  try {
    const __obj = JSON.parse(line) as { id?: string; user?: { avatar_url?: string }; error?: string }
    if (typeof __obj.id !== 'string') return
    const __url = __obj.user?.avatar_url ?? null
    resolve_id(__obj.id, __url)
  } catch {
    // - malformed line. nothing actionable; the timeout-based cleanup at end of flush handles ids - \\
    // - that never got a line. - \\
  }

}

// !!! COMPONENT !!! \\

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
 *   to the fresh URL. refetch goes through the shared batched queue so multiple components with
 *   broken avatars on the same render fan in to one server call.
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
    const __fresh = await request_discord_avatar_refresh(discord_id)
    if (__fresh && __fresh !== current_url) set_current_url(__fresh)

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
