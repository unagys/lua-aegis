'use client'

// - Mintlify-style MDX building blocks. all components here are auto-registered in                  - \\
// - mdx-components.tsx so .mdx pages can use <Steps>, <Step>, <Card>, <Accordion>, <AccordionGroup>  - \\
// - without importing anything. 'use client' once for the whole module because @solar-icons/react,   - \\
// - HeroUI, and React state touch createContext at module load.                                       - \\
import Link              from 'next/link'
import Image             from 'next/image'
import { useState,
         useEffect,
         useRef,
         Children,
         isValidElement,
         type ReactNode,
         type CSSProperties } from 'react'
import { AltArrowDown }   from '@solar-icons/react'
import { Camera }         from '@solar-icons/react'
import { DocsMdxIcon }    from './docs_mdx_icon'
import { cn }             from '@/lib/utils'

// ━━━ STEPS ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * @description Numbered vertical step list. Children should be <Step> elements; non-Step children
 *              fall through unchanged.
 * @param children one or more <Step> elements
 * @returns        JSX element
 */
export function Steps({ children }: { children: ReactNode }) {

  // - Authors put <Step>s inside <Steps> by convention; we don't introspect element type (Turbopack's - \\
  // - Fast Refresh wraps components, breaking displayName + reference-equality).                      - \\
  const items = Children.toArray(children).filter(isValidElement)

  const ol_ref                    = useRef<HTMLOListElement | null>(null)
  const [progress,   set_progress]  = useState(0)   // 0..100 — % of OL height above the "reading line"
  const [read_count, set_read_count] = useState(0)  // how many step circles are above the reading line

  // - Scroll tracker. Sets a CSS var (--steps-progress) on the OL for the line gradient, and counts - \\
  // - how many step centers are above the viewport's reading line (45% from top). Each step circle  - \\
  // - whose index < read_count is rendered as "read" (solid blue + white).                           - \\
  useEffect(() => {

    const ol = ol_ref.current
    if (!ol) return

    let raf_id : number | null = null

    const update = () => {
      raf_id = null
      const rect = ol.getBoundingClientRect()
      const vh   = window.innerHeight
      const line = vh * 0.45            // viewport's "reading line" — 45% from the top

      // % of OL that has crossed the reading line (0..100)
      let p = 0
      if      (rect.top    >= line) p = 0
      else if (rect.bottom <= line) p = 100
      else                          p = ((line - rect.top) / rect.height) * 100

      // count circles whose vertical center is at or above the reading line
      const circles = ol.querySelectorAll<HTMLElement>('[data-step-circle]')
      let count = 0
      circles.forEach((c) => {
        const r = c.getBoundingClientRect()
        if (r.top + r.height / 2 <= line) count++
      })

      set_progress((prev) => (Math.abs(prev - p) < 0.5 ? prev : p))  // round to avoid micro-rerenders
      set_read_count((prev) => (prev === count ? prev : count))
    }

    const on_scroll = () => {
      if (raf_id !== null) return
      raf_id = requestAnimationFrame(update)
    }

    update()
    window.addEventListener('scroll', on_scroll, { passive: true })
    window.addEventListener('resize', on_scroll, { passive: true })

    return () => {
      if (raf_id !== null) cancelAnimationFrame(raf_id)
      window.removeEventListener('scroll', on_scroll)
      window.removeEventListener('resize', on_scroll)
    }
  }, [items.length])

  return (
    <ol
      ref      ={ol_ref}
      className="relative my-6 list-none space-y-6 pl-0"
      style    ={{ '--steps-progress': `${progress}%` } as CSSProperties}
    >

      {/* CONTINUOUS LINE — gradient white→muted at scroll position, painted under the circles */}
      <span
        aria-hidden="true"
        className  ="absolute left-[13.5px] top-3 bottom-3 w-px"
        style      ={{
          background:
            'linear-gradient(to bottom,' +
            ' #ffffff 0%,' +
            ' #ffffff var(--steps-progress),' +
            ' color-mix(in oklab, var(--foreground) 15%, transparent) var(--steps-progress),' +
            ' color-mix(in oklab, var(--foreground) 15%, transparent) 100%)',
        }}
      />

      {items.map((child, i) => {
        const is_read = i < read_count
        return (
          <li key={i} className="relative grid grid-cols-[auto_1fr] gap-4">
            <span
              data-step-circle
              aria-hidden="true"
              className   ={cn(
                'relative z-10 mt-[2px] inline-flex h-7 w-7 items-center justify-center rounded-full text-[12.5px] font-semibold transition-colors duration-200',
                is_read
                  ? 'bg-[#006FEE] text-white'
                  : 'bg-[oklch(0.27_0_0)] text-foreground/50',
              )}
            >
              {i + 1}
            </span>
            <div className="min-w-0">{child}</div>
          </li>
        )
      })}
    </ol>
  )
}

interface step_props {
  title       : string
  /** - path to a real screenshot. Renders <Image> framed at the top of the step. - */
  image      ?: string
  /** - intrinsic dimensions of the image — used by next/image for srcset + aspect ratio. - */
  imageWidth ?: number
  imageHeight?: number
  imageAlt   ?: string
  /** - placeholder hint shown when no screenshot is available yet. mutually exclusive with `image`. - */
  placeholder?: string
  children    : ReactNode
}

/**
 * @description Single step inside <Steps>. Supports three layouts:
 *               • Title + body (default)
 *               • Screenshot at top → title → body (when `image` is set)
 *               • Placeholder frame at top → title → body (when `placeholder` is set, for drafts)
 * @returns        JSX element
 */
export function Step({ title, image, imageWidth = 1440, imageHeight = 900, imageAlt, placeholder, children }: step_props) {

  return (
    <div className="space-y-2">

      <p className="text-[15px] font-semibold leading-snug text-foreground tracking-[-0.01em]">
        {title}
      </p>
      <div className="text-[14.5px] leading-[1.7] text-foreground/80 [&>p]:my-2 [&>ul]:my-3 [&>ol]:my-3 [&>pre]:my-3">
        {children}
      </div>

      {image && (
        <figure className="mt-3 overflow-hidden rounded-lg border border-foreground/10 bg-[oklch(0.18_0_0)]">
          <Image
            src       ={image}
            alt       ={imageAlt ?? title}
            width     ={imageWidth}
            height    ={imageHeight}
            className ="h-auto w-full"
          />
        </figure>
      )}

      {!image && placeholder && (
        <figure className="mt-3 overflow-hidden rounded-lg border border-dashed border-foreground/15 bg-[oklch(0.18_0_0)]">
          <div className="relative flex aspect-[16/9] flex-col items-center justify-center gap-2 px-6 text-center">
            <Camera size={20} color="currentColor" weight="Linear" className="text-foreground/35" />
            <p className="text-[12px] font-medium text-foreground/45">
              screenshot · {placeholder}
            </p>
          </div>
        </figure>
      )}
    </div>
  )
}
Step.displayName = 'Step'

// ━━━ ACCORDION ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * @description Group wrapper for accordions. Adds shared divider styling.
 * @param children one or more <Accordion> elements
 * @returns        JSX element
 */
export function AccordionGroup({ children }: { children: ReactNode }) {

  return (
    <div className="my-6 divide-y divide-separator rounded-md border border-separator overflow-hidden">
      {children}
    </div>
  )
}

interface accordion_props {
  title       : string
  icon       ?: string
  defaultOpen?: boolean
  children    : ReactNode
}

/**
 * @description Collapsible accordion with optional icon. Controlled internally via useState.
 * @param title       label shown in the header
 * @param icon        optional Mintlify-style icon name (key, bolt, square-check, etc.)
 * @param defaultOpen open on mount when true
 * @param children    panel body
 * @returns           JSX element
 */
export function Accordion({ title, icon, defaultOpen = false, children }: accordion_props) {

  const [open, set_open] = useState(defaultOpen)

  return (
    <div className="bg-surface">
      <button
        type     ="button"
        onClick  ={() => set_open(!open)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-[14.5px] font-medium text-foreground hover:bg-default/40 transition-colors"
      >
        {icon && (
          <span className="shrink-0 text-foreground/70">
            <DocsMdxIcon name={icon} size={16} weight="Bold" />
          </span>
        )}
        <span className="flex-1">{title}</span>
        <AltArrowDown
          size      ={14}
          color     ="currentColor"
          weight    ="Bold"
          className ={`shrink-0 text-foreground/60 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        <div className="border-t border-separator px-4 py-3.5 text-[14px] leading-[1.7] text-foreground/80 [&>p]:my-2 [&>ul]:my-3 [&>pre]:my-3">
          {children}
        </div>
      )}
    </div>
  )
}

// ━━━ CARD ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

interface card_props {
  title    : string
  icon    ?: string
  href    ?: string
  children?: ReactNode
}

/**
 * @description Mintlify-style content card with title + optional icon + optional href. When href is
 *              provided, the whole card becomes a Next.js link.
 * @param title    card heading
 * @param icon     optional Mintlify-style icon name
 * @param href     optional URL — internal (/foo) or external (https://…)
 * @param children body content
 * @returns        JSX element
 */
export function MdxCard({ title, icon, href, children }: card_props) {

  const inner = (
    <div className="group h-full rounded-md border border-separator bg-surface p-5 transition-all hover:border-[color-mix(in_oklab,var(--accent)_45%,transparent)] hover:shadow-sm">
      <div className="flex items-center gap-2.5">
        {icon && (
          <span className="text-accent">
            <DocsMdxIcon name={icon} size={18} weight="Bold" />
          </span>
        )}
        <p className="text-[14.5px] font-semibold text-foreground tracking-[-0.01em]">
          {title}
        </p>
      </div>
      {children && (
        <div className="mt-2 text-[13.5px] leading-[1.65] text-foreground/75 [&>p]:my-1.5 [&>ul]:my-2 [&>ul]:list-disc [&>ul]:pl-5 [&>ul]:space-y-1 [&_strong]:text-foreground">
          {children}
        </div>
      )}
    </div>
  )

  if (href) {
    const is_internal = href.startsWith('/') || href.startsWith('#')
    if (is_internal) {
      return <Link href={href} className="block no-underline">{inner}</Link>
    }
    return <a href={href} target="_blank" rel="noopener noreferrer" className="block no-underline">{inner}</a>
  }

  return inner
}

// ━━━ CARD GROUP ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

interface card_group_props {
  cols     ?: 1 | 2 | 3 | 4
  children  : ReactNode
}

/**
 * @description Grid wrapper for <MdxCard>. Defaults to 2 columns on md+.
 * @param cols     responsive column count at md breakpoint (1, 2, 3, 4)
 * @param children one or more <Card> elements
 * @returns        JSX element
 */
export function CardGroup({ cols = 2, children }: card_group_props) {

  const grid = {
    1: 'grid-cols-1',
    2: 'grid-cols-1 md:grid-cols-2',
    3: 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3',
    4: 'grid-cols-1 md:grid-cols-2 lg:grid-cols-4',
  }[cols]

  return (
    <div className={`my-6 grid ${grid} gap-4`}>
      {children}
    </div>
  )
}
