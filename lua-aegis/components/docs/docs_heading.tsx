'use client'

// - Vercel-style heading with a hover-revealed `#` permalink. Wraps h1–h4 so every heading in MDX   - \\
// - gets the same treatment automatically (rehype-slug provides the id). Click on the `#` copies     - \\
// - the absolute URL+anchor to clipboard — the gesture users expect from a docs site.                - \\
import type { ReactNode } from 'react'
import { cn }             from '@/lib/utils'

interface props {
  level     : 1 | 2 | 3 | 4
  id       ?: string
  children  : ReactNode
  className?: string
}

const __level_classes: Record<1 | 2 | 3 | 4, string> = {
  1: 'mt-2 mb-5 text-[22px] sm:text-[26px] lg:text-[30px] leading-[1.2] tracking-[-0.02em] font-semibold text-foreground',
  2: 'mt-10 mb-3 text-[20px] sm:text-[24px] leading-[1.3] tracking-[-0.02em] font-semibold text-foreground',
  3: 'mt-7 mb-2 text-[16px] sm:text-[18px] leading-[1.35] tracking-[-0.01em] font-semibold text-foreground',
  4: 'mt-6 mb-2 text-[14px] sm:text-[16px] leading-[1.4] font-semibold text-foreground',
}

/**
 * @description Heading element with a hover-revealed `#` permalink to the left. Used by the MDX
 *              renderer for h1–h4 so every heading is anchor-linkable.
 * @param level  1–4 (chooses the HTML tag + size class)
 * @param id     stable id (provided by rehype-slug during MDX compile)
 * @returns      JSX element
 */
export function DocsHeading({ level, id, children, className }: props) {

  const Tag = `h${level}` as 'h1' | 'h2' | 'h3' | 'h4'

  const copy_link = () => {
    if (!id || typeof window === 'undefined') return
    const url = `${window.location.origin}${window.location.pathname}#${id}`
    navigator.clipboard?.writeText(url).catch(() => {})
  }

  return (
    <Tag
      id        ={id}
      className ={cn('group relative scroll-mt-24', __level_classes[level], className)}
    >
      {id && (
        <a
          href     ={`#${id}`}
          onClick  ={copy_link}
          aria-label="Copy link to this section"
          className="absolute -left-5 top-1/2 hidden -translate-y-1/2 select-none text-foreground/40 no-underline opacity-0 transition-opacity hover:text-accent group-hover:opacity-100 focus-visible:opacity-100 md:inline"
        >
          #
        </a>
      )}
      {children}
    </Tag>
  )
}
