'use client'

// - Cloudflare Turnstile widget (explicit-render). emits the solved token via on_token; on_token(null) - \\
// - on expiry / error so the caller can re-disable its submit. renders nothing when no sitekey is set  - \\
// - (local dev). the token is ONLY a proof-of-solve — every consumer MUST still verify it server-side  - \\
// - with verify_turnstile. mount logic mirrors the ad-reward entry gate.                               - \\
import { useEffect, useRef } from 'react'

const __sitekey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? '').trim()

// - true when a sitekey is bundled — callers gate their "configured" UX on this. - \\
export const __turnstile_configured = __sitekey !== ''

interface turnstile_props {
  on_token: (token: string | null) => void
  theme  ?: 'auto' | 'light' | 'dark'
  className?: string
}

interface __turnstile_api {
  render: (el: Element, opts: Record<string, unknown>) => string | undefined
  remove: (id: string) => void
}

/**
 * @description render a Cloudflare Turnstile challenge. solved token → on_token(token); expiry/error →
 *   on_token(null). no-ops (renders nothing) when NEXT_PUBLIC_TURNSTILE_SITE_KEY is unset.
 * @param {turnstile_props} props
 * @returns {JSX.Element | null}
 */
export function TurnstileWidget({ on_token, theme = 'auto', className }: turnstile_props) {

  const container_ref  = useRef<HTMLDivElement | null>(null)
  const widget_id_ref  = useRef<string | undefined>(undefined)
  const rendered_ref   = useRef(false)
  const on_token_ref   = useRef(on_token)
  on_token_ref.current = on_token

  useEffect(() => {

    if (!__sitekey || typeof window === 'undefined' || !container_ref.current) return

    // - inject the CF script once per page lifetime (explicit-render mode). - \\
    if (!document.querySelector('script[data-aegis-turnstile]')) {
      const s = document.createElement('script')
      s.src   = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
      s.async = true
      s.defer = true
      s.setAttribute('data-aegis-turnstile', 'true')
      document.head.appendChild(s)
    }

    const __w = window as unknown as { turnstile?: __turnstile_api }

    const try_render = () => {
      if (rendered_ref.current || !container_ref.current || !__w.turnstile) return
      const id = __w.turnstile.render(container_ref.current, {
        sitekey            : __sitekey,
        callback           : (t: string) => on_token_ref.current(t),
        'expired-callback' : () => on_token_ref.current(null),
        'error-callback'   : () => on_token_ref.current(null),
        theme,
        size               : 'flexible',
      })
      if (id !== undefined) {
        rendered_ref.current = true
        widget_id_ref.current = id
      }
    }

    let __poll: ReturnType<typeof setInterval> | null = null
    if (__w.turnstile) {
      try_render()
    } else {
      // - poll until window.turnstile is ready, hard-stop at 10s (ad blocker / CSP / network). - \\
      let elapsed = 0
      __poll = setInterval(() => {
        elapsed += 100
        if (__w.turnstile)      { if (__poll) clearInterval(__poll); try_render() }
        else if (elapsed >= 10_000) { if (__poll) clearInterval(__poll) }
      }, 100)
    }

    return () => {
      if (__poll) clearInterval(__poll)
      try { if (widget_id_ref.current) __w.turnstile?.remove(widget_id_ref.current) } catch { /* widget already gone */ }
      rendered_ref.current  = false
      widget_id_ref.current = undefined
    }

  }, [theme])

  if (!__sitekey) return null
  return <div ref={container_ref} className={className} />

}
