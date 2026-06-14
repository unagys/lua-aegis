'use client'

// - app-level theme provider — dashboard dark / light / system. drives the ROOT <html> .light/.dark - \\
// - class so the global Topbar + dashboard shell + every page follow it. persisted to a cookie that - \\
// - the root layout reads server-side, so the first paint already carries the right class (no flash). - \\
// - marketing + auth surfaces wrap themselves in a forced .dark, so they stay dark regardless.        - \\

import { createContext,
         useCallback,
         useContext,
         useEffect,
         useMemo,
         useState,
         type ReactNode } from 'react'
import { Select, ListBox }          from '@hui-component/select'
import { __THEME_COOKIE,
         __THEME_MAX_AGE,
         theme_cookie_domain,
         type theme_pref }          from '@/lib/theme_cookie'

type resolved_theme = 'light' | 'dark'

interface theme_ctx {
  theme    : theme_pref       // - the user's explicit choice - \\
  resolved : resolved_theme   // - the effective theme ('system' → current OS preference) - \\
  set_theme: (next: theme_pref) => void
}

const __ctx = createContext<theme_ctx | null>(null)

// !!! INTERNALS !!! \\

function __system_dark(): boolean {

  if (typeof window === 'undefined') return true
  try { return window.matchMedia('(prefers-color-scheme: dark)').matches } catch { return true }

}

function __resolve(pref: theme_pref): resolved_theme {

  if (pref === 'light' || pref === 'dark') return pref
  return __system_dark() ? 'dark' : 'light'

}

// - write the .light/.dark class onto <html>. the inline no-flash script in the root layout has - \\
// - already done this for the first paint; this keeps it in sync on every change.               - \\
function __apply(resolved: resolved_theme) {

  if (typeof document === 'undefined') return
  const el = document.documentElement
  el.classList.remove('light', 'dark')
  el.classList.add(resolved)

}

function __write_cookie(pref: theme_pref) {

  if (typeof document === 'undefined') return
  const __domain = theme_cookie_domain()
  let __str = `${__THEME_COOKIE}=${pref}; path=/; max-age=${__THEME_MAX_AGE}; samesite=lax`
  if (__domain) __str += `; domain=${__domain}`
  if (window.location.protocol === 'https:') __str += '; secure'
  document.cookie = __str

}

// !!! PROVIDER !!! \\

/**
 * @description app theme provider. seeds from the server-read cookie preference so React state +
 *   the <html> class agree on first render, then keeps both in sync (and follows the OS while on
 *   'system'). place once in the root layout around children.
 * @param {{ initial: theme_pref, children: ReactNode }} props - `initial` is the cookie pref read on the server
 * @returns {JSX.Element}
 */
export function ThemeProvider({ initial, children }: { initial: theme_pref; children: ReactNode }) {

  const [theme, set_theme_state] = useState<theme_pref>(initial)
  // - seed `resolved` deterministically (system → dark, matching the SSR <html> default) so the - \\
  // - first client render matches the server; the effect below corrects it to the real OS pref.  - \\
  const [resolved, set_resolved] = useState<resolved_theme>(initial === 'light' ? 'light' : 'dark')

  // - re-resolve + apply whenever the preference changes. - \\
  useEffect(() => {
    const __r = __resolve(theme)
    set_resolved(__r)
    __apply(__r)
  }, [theme])

  // - while on 'system', follow live OS theme changes. - \\
  useEffect(() => {
    if (theme !== 'system') return
    const __mq = window.matchMedia('(prefers-color-scheme: dark)')
    const __on_change = () => {
      const __r: resolved_theme = __mq.matches ? 'dark' : 'light'
      set_resolved(__r)
      __apply(__r)
    }
    __mq.addEventListener('change', __on_change)
    return () => __mq.removeEventListener('change', __on_change)
  }, [theme])

  const set_theme = useCallback((next: theme_pref) => {
    set_theme_state(next)
    __write_cookie(next)
  }, [])

  const value = useMemo<theme_ctx>(() => ({ theme, resolved, set_theme }), [theme, resolved, set_theme])

  return <__ctx.Provider value={value}>{children}</__ctx.Provider>

}

/**
 * @description read the current theme + setter. safe outside a provider (returns inert defaults).
 * @returns {theme_ctx}
 */
export function useTheme(): theme_ctx {

  const v = useContext(__ctx)
  if (!v) return { theme: 'system', resolved: 'dark', set_theme: () => {} }
  return v

}

// !!! CONTROL !!! \\

/**
 * @description theme picker dropdown (Dark / Light / System) — the appearance control for the
 *   Settings → Theme tab. driven by `theme` (the explicit choice) so it never mismatches on hydrate.
 * @param {{ className?: string }} props
 * @returns {JSX.Element}
 */
export function ThemeDropdown({ className }: { className?: string }) {

  const { theme, set_theme } = useTheme()

  return (
    <Select
      aria-label       ="Theme"
      selectedKey      ={theme}
      onSelectionChange={key => { if (key) set_theme(key as theme_pref) }}
      className        ={className}
    >
      <Select.Trigger className="bg-foreground/[0.06] hover:bg-foreground/[0.09] transition-colors">
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover className="min-w-36">
        <ListBox>
          <ListBox.Item id="dark"   textValue="Dark"  >Dark   <ListBox.ItemIndicator /></ListBox.Item>
          <ListBox.Item id="light"  textValue="Light" >Light  <ListBox.ItemIndicator /></ListBox.Item>
          <ListBox.Item id="system" textValue="System">System <ListBox.ItemIndicator /></ListBox.Item>
        </ListBox>
      </Select.Popover>
    </Select>
  )

}
