'use client'

// - docs theme provider. writes HeroUI's `.light` / `.dark` class to .docs-root so all HeroUI - \\
// - tokens (--background, --foreground, --surface, --muted, --border, …) cascade from there.    - \\
// - persisted to localStorage. doesn't touch html.className — the dashboard stays dark.         - \\
import { createContext,
         useContext,
         useLayoutEffect,
         useState,
         type ReactNode }   from 'react'
import { Button }           from '@hui-component/button'
import { SunFog, MoonFog }  from '@solar-icons/react'

export type docs_theme = 'light' | 'dark'

const __STORAGE = 'la-docs-theme'

interface ctx_value {
  theme    : docs_theme
  set_theme: (next: docs_theme) => void
}

const __ctx = createContext<ctx_value | null>(null)

function __read(): docs_theme {
  if (typeof window === 'undefined') return 'light'
  try {
    const v = window.localStorage.getItem(__STORAGE)
    if (v === 'dark' || v === 'light') return v
  } catch {}
  return 'light'
}

function __apply(theme: docs_theme) {
  if (typeof document === 'undefined') return
  const root = document.querySelector('.docs-root') as HTMLElement | null
  if (!root) return
  root.classList.remove('light', 'dark')
  root.classList.add(theme)
}

export function DocsThemeProvider({ children }: { children: ReactNode }) {

  const [theme, set_theme_state] = useState<docs_theme>('light')

  useLayoutEffect(() => {
    const initial = __read()
    set_theme_state(initial)
    __apply(initial)
  }, [])

  const set_theme = (next: docs_theme) => {
    set_theme_state(next)
    __apply(next)
    try { window.localStorage.setItem(__STORAGE, next) } catch {}
  }

  return (
    <__ctx.Provider value={{ theme, set_theme }}>
      {children}
    </__ctx.Provider>
  )
}

export function useDocsTheme(): ctx_value {
  const v = useContext(__ctx)
  if (!v) return { theme: 'light', set_theme: () => {} }
  return v
}

export function DocsThemeToggle() {
  const { theme, set_theme } = useDocsTheme()
  const is_dark = theme === 'dark'
  return (
    <Button
      variant   ="ghost"
      size      ="sm"
      isIconOnly
      onPress   ={() => set_theme(is_dark ? 'light' : 'dark')}
      aria-label={is_dark ? 'Switch to light mode' : 'Switch to dark mode'}
    >
      {is_dark
        ? <SunFog  size={16} color="currentColor" weight="Linear" />
        : <MoonFog size={16} color="currentColor" weight="Linear" />}
    </Button>
  )
}
