'use client'

// - HTTP endpoint label — colored method chip + full URL + copy-to-clipboard button. one line; URL    - \\
// - gets horizontal scroll + edge fade (HeroUI ScrollShadow) when it overflows. on mouse-enter, the   - \\
// - URL auto-scrolls back and forth (sine ease) so the operator can read the whole thing without      - \\
// - manually dragging. resets to the start on mouse-leave.                                            - \\
import { useEffect,
         useRef,
         useState }              from 'react'
import { Chip }                  from '@hui-component/chip'
import { ScrollShadow }          from '@heroui/react/scroll-shadow'
import { IconCopy, IconCheck }   from './docs_icons'
import { cn }                    from '@/lib/utils'

type method = 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT' | 'OPTIONS'

// - method → HeroUI Chip color. green = read, accent = create, yellow = update, red = delete.    - \\
// - HeroUI v3 dropped 'primary' — POST routes use 'accent' instead (the new HeroUI brand color).  - \\
const __chip_color: Record<method, 'accent' | 'success' | 'warning' | 'danger' | 'default'> = {
  GET    : 'success',
  POST   : 'accent',
  PATCH  : 'warning',
  PUT    : 'warning',
  DELETE : 'danger',
  OPTIONS: 'default',
}

export function DocsEndpoint({ method, path }: { method: method; path: string }) {

  const [copied,   set_copied]   = useState(false)
  const [hovering, set_hovering] = useState(false)
  const __scroll_ref             = useRef<HTMLDivElement>(null)

  const __copy = async () => {
    try {
      await navigator.clipboard.writeText(path)
      set_copied(true)
      window.setTimeout(() => set_copied(false), 1500)
    } catch { /* silent — no toast infra here */ }
  }

  // - hover marquee. ping-pongs scrollLeft 0 ↔ max via a sine curve so motion eases at the endpoints  - \\
  // - instead of jerking. speed scales with overflow distance, floored at 1.5s one-way for readability. - \\
  useEffect(() => {

    const __el = __scroll_ref.current
    if (!__el) return

    if (!hovering) {
      __el.scrollLeft = 0
      return
    }

    const __max = __el.scrollWidth - __el.clientWidth
    if (__max <= 0) return    // - URL fits, nothing to scroll - \\

    const __px_per_sec  = 80
    const __duration_ms = Math.max(1500, (__max / __px_per_sec) * 1000)
    const __cycle_ms    = __duration_ms * 2

    let __raf   = 0
    let __start = 0

    const __tick = (__now: number) => {
      if (!__start) __start = __now
      const __elapsed = __now - __start
      const __phase   = ((__elapsed % __cycle_ms) / __cycle_ms) * 2 * Math.PI
      const __t       = (1 - Math.cos(__phase)) / 2     // - 0 → 1 → 0 - \\
      __el.scrollLeft = __max * __t
      __raf = requestAnimationFrame(__tick)
    }

    __raf = requestAnimationFrame(__tick)
    return () => cancelAnimationFrame(__raf)

  }, [hovering])

  return (
    <div
      className   ="my-4 flex w-full items-center gap-3"
      onMouseEnter={() => set_hovering(true)}
      onMouseLeave={() => set_hovering(false)}
    >

      <Chip color={__chip_color[method]} variant="soft" size="sm" className="shrink-0">
        <span className="font-bold tracking-wide text-[10.5px]">{method}</span>
      </Chip>

      {/* - ScrollShadow gives the edge fade + the scrollable surface for the marquee. - */}
      <ScrollShadow
        ref         ={__scroll_ref}
        orientation ="horizontal"
        hideScrollBar
        size        ={20}
        offset      ={2}
        className   ="min-w-0"
      >
        <code className="block whitespace-nowrap text-[13px] font-mono text-foreground/90">
          {path}
        </code>
      </ScrollShadow>

      <button
        type      ="button"
        onClick   ={__copy}
        aria-label={copied ? 'Copied' : 'Copy URL'}
        className ="relative inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-foreground/55 hover:bg-default/60 hover:text-foreground transition-colors duration-200"
      >
        <span
          aria-hidden
          className={cn(
            'absolute inline-flex transition-opacity duration-200',
            copied ? 'opacity-0' : 'opacity-100',
          )}
        >
          <IconCopy size={14} />
        </span>
        <span
          aria-hidden
          className={cn(
            'absolute inline-flex text-success transition-opacity duration-200',
            copied ? 'opacity-100' : 'opacity-0',
          )}
        >
          <IconCheck size={14} />
        </span>
      </button>

    </div>
  )
}
