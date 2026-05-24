'use client'

// - section with an anchored h2 — emil-style hover link icon. scrolls into view with scroll-mt-24 to - \\
// - clear the sticky navbar. registers itself with the TOC context so the right rail can track it.    - \\
import { useEffect,
         useRef }        from 'react'
import Link              from 'next/link'
import { LinkRound }     from '@solar-icons/react'
import { docs_toc_emit } from './docs_toc'

interface props {
  id      : string
  title   : string
  children: React.ReactNode
}

export function DocsSection({ id, title, children }: props) {

  const ref = useRef<HTMLElement | null>(null)

  useEffect(() => {
    docs_toc_emit(id, title)
    const el = ref.current
    if (!el) return

    const io = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            // - shallow URL update so the sidebar's hash-driven highlight tracks scroll. - \\
            if (window.location.hash !== `#${id}`) {
              window.history.replaceState(null, '', `#${id}`)
              window.dispatchEvent(new Event('hashchange'))
            }
          }
        }
      },
      // - trigger when the section's top crosses ~30% from the viewport top. - \\
      { rootMargin: '-30% 0px -60% 0px', threshold: 0 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [id, title])

  return (
    <section ref={ref} id={id} className="scroll-mt-24 pt-10 first:pt-2 not-first:border-t not-first:border-separator">
      <h2 className="group/h2 -ml-7 flex items-center gap-2 pt-8 first:pt-0 text-[24px] tracking-[-0.025em] font-semibold text-foreground">
        <Link
          href     ={`#${id}`}
          aria-label={`Link to ${title}`}
          className="opacity-0 group-hover/h2:opacity-100 transition-opacity inline-flex items-center text-muted hover:text-foreground"
        >
          <LinkRound size={15} color="currentColor" weight="Linear" />
        </Link>
        {title}
      </h2>
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  )
}
