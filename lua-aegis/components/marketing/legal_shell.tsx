'use client'

import Link                                       from 'next/link'
import { useEffect, useMemo, useRef, useState }   from 'react'
import { AltArrowDown }                            from '@solar-icons/react'
import { MarketingFooterMini }                     from '@/components/marketing/footer_mini'
import type { legal_doc, legal_block, legal_section } from '@/lib/legal_content'

// - shared chrome for the marketing legal pages (terms / privacy / cookies). renders a long-form     - \\
// -  document with a sticky, numbered table of contents on the right (Vercel-style structure) on the   - \\
// -  brand's dark surface. mounted inside the (marketing) route group, so the navbar, Unica77 font,    - \\
// -  black background, and Lenis smooth-scroll are inherited from app/(marketing)/layout.tsx.          - \\
// -                                                                                                     - \\
// - content is data-driven from lib/legal_content.ts so all three pages share identical type, spacing, - \\
// -  numbering, and TOC behavior. edit copy there, not here.                                            - \\

// - lenis instance the marketing layout exposes on window. mirrors the navbar's scroll plumbing so    - \\
// -  TOC clicks scroll through the same raf loop instead of fighting it. - \\
type lenis_window = Window & { __lenis?: { scrollTo: (t: number | HTMLElement, o?: { offset?: number }) => void } }

// - flat anchor descriptor for both the TOC and the scroll-spy observer (sections + subsections). - \\
interface toc_entry {
  id    : string
  number: string
  title : string
  child : boolean
}

/**
 * @description smooth-scroll to a section heading, preferring the page's Lenis instance and falling
 *   back to native scroll. honors reduced-motion by jumping instantly.
 * @param {string} id - the target heading element id
 * @returns {void}
 */
function scroll_to_section(id: string): void {

  const el = document.getElementById(id)
  if (!el) return

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (reduce) {
    el.scrollIntoView({ behavior: 'auto', block: 'start' })
    return
  }

  const lenis = (window as lenis_window).__lenis
  if (lenis) lenis.scrollTo(el, { offset: -88 })
  else       el.scrollIntoView({ behavior: 'smooth', block: 'start' })

}

/**
 * @description renders an inline copy string, expanding **bold** spans and [text](href) links.
 *   internal hrefs (starting with /) route through next/link.
 * @param {string} text - the raw block content
 * @returns {React.ReactNode}
 */
function render_inline(text: string): React.ReactNode {

  // - one pass over the string via matchAll, matching either **bold** or [label](href); everything   - \\
  // -  in between is plain text. - \\
  const pattern = /\*\*(.+?)\*\*|\[(.+?)\]\((.+?)\)/g
  const nodes: React.ReactNode[] = []
  let   last  = 0

  for (const m of text.matchAll(pattern)) {

    const idx = m.index ?? 0
    if (idx > last) nodes.push(text.slice(last, idx))

    if (m[1] !== undefined) {
      nodes.push(<strong key={idx} className="font-medium text-white/85">{m[1]}</strong>)
    } else {
      const label = m[2] as string
      const href  = m[3] as string
      nodes.push(
        <Link key={idx} href={href} className="text-blue-400 underline decoration-blue-400/30 underline-offset-2 transition-colors hover:text-blue-300 hover:decoration-blue-300/60">
          {label}
        </Link>,
      )
    }

    last = idx + m[0].length

  }

  if (last < text.length) nodes.push(text.slice(last))

  return nodes

}

/**
 * @description a small "+" crosshair (inline SVG) drawn on a grid intersection in the decorative frame.
 *   the wrapper span is a zero-size anchor placed on the point; the SVG centers on that origin. purely
 *   decorative — hidden from assistive tech.
 * @param {{ className?: string }} props - positioning classes placing the anchor on the intersection
 * @returns {JSX.Element}
 */
function PlusMark({ className }: { className?: string }) {

  return (
    <span aria-hidden className={`pointer-events-none absolute z-10 ${className ?? ''}`}>
      <svg
        width    ="28"
        height   ="28"
        viewBox  ="0 0 28 28"
        fill     ="none"
        className="absolute -translate-x-1/2 -translate-y-1/2 text-white/55"
      >
        <path d="M14 1V27M1 14H27" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </span>
  )

}

/**
 * @description the four-pointed Gemini-style sparkle as a bare inline SVG. size and color come from the
 *   caller's className. shared by the corner marker and the section dividers.
 * @param {{ className?: string }} props
 * @returns {JSX.Element}
 */
function GeminiGlyph({ className }: { className?: string }) {

  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" className={className}>
      <path d="M12 0C12 6.627 6.627 12 0 12C6.627 12 12 17.373 12 24C12 17.373 17.373 12 24 12C17.373 12 12 6.627 12 0Z" fill="currentColor" />
    </svg>
  )

}

/**
 * @description a Gemini sparkle marking the bottom-right of the frame. positioned via a zero-size anchor
 *   span; the glyph centers on that point. purely decorative.
 * @param {{ className?: string }} props - positioning classes placing the anchor on the corner
 * @returns {JSX.Element}
 */
function GeminiMark({ className }: { className?: string }) {

  return (
    <span aria-hidden className={`pointer-events-none absolute z-10 ${className ?? ''}`}>
      <GeminiGlyph className="absolute size-[18px] -translate-x-1/2 -translate-y-1/2 text-white/60" />
    </span>
  )

}

/**
 * @description horizontal separator above each section: a hairline with a small Gemini sparkle at its
 *   left end. decorative.
 * @returns {JSX.Element}
 */
function SectionDivider() {

  return (
    <div aria-hidden className="mb-8 flex items-center gap-3 text-white/45">
      <GeminiGlyph className="size-3.5 shrink-0" />
      <span className="h-px flex-1 bg-white/[0.12]" />
    </div>
  )

}

/**
 * @description renders a single body block — a paragraph or a bulleted list.
 * @param {legal_block} block - the block to render
 * @returns {JSX.Element}
 */
function LegalBlock({ block }: { block: legal_block }) {

  if (block.kind === 'list') {
    return (
      <ul className="mt-3 space-y-2 pl-5 list-disc marker:text-white/25">
        {block.items.map((it, i) => (
          <li key={i} className="text-[14px] leading-relaxed text-white/55">{render_inline(it)}</li>
        ))}
      </ul>
    )
  }

  return (
    <p className="mt-3 text-[14px] leading-relaxed text-white/55">{render_inline(block.content)}</p>
  )

}

/**
 * @description renders one numbered section and any numbered subsections, with anchor ids for the TOC.
 * @param {legal_section} section - the section to render
 * @returns {JSX.Element}
 */
function LegalSectionBlock({ section }: { section: legal_section }) {

  return (
    <section>

      <SectionDivider />

      <h2 id={section.id} className="scroll-mt-28 text-[23px] font-semibold tracking-tight text-white">
        <span className="text-white/40 tabular-nums">{section.number}.</span> {section.title}
      </h2>

      {section.blocks.map((b, i) => <LegalBlock key={i} block={b} />)}

      {section.subsections?.map(sub => (
        <div key={sub.id} className="mt-7">
          <h3 id={sub.id} className="scroll-mt-28 text-[17px] font-semibold tracking-tight text-white">
            <span className="text-white/40 tabular-nums">{sub.number}</span> {sub.title}
          </h3>
          {sub.blocks.map((b, i) => <LegalBlock key={i} block={b} />)}
        </div>
      ))}

    </section>
  )

}

/**
 * @description page shell for a marketing legal document — header, two-column body with a sticky
 *   numbered table of contents + scroll-spy, and the marketing footer.
 * @param {{ doc: legal_doc }} props
 * @returns {JSX.Element}
 */
export function MarketingLegalShell({ doc }: { doc: legal_doc }) {

  // - flatten sections + subsections into the ordered list used by both the TOC and the spy. - \\
  const entries: toc_entry[] = useMemo(() => {

    const out: toc_entry[] = []
    for (const s of doc.sections) {
      out.push({ id: s.id, number: s.number, title: s.title, child: false })
      for (const sub of s.subsections ?? []) {
        out.push({ id: sub.id, number: sub.number, title: sub.title, child: true })
      }
    }
    return out

  }, [doc])

  const [active, set_active] = useState<string>(entries[0]?.id ?? '')
  const details_ref          = useRef<HTMLDetailsElement>(null)

  // - scroll-spy: mark the heading nearest the top of the viewport as active. rootMargin pulls the   - \\
  // -  activation line down to ~120px so a heading lights up as it settles under the fixed navbar.    - \\
  useEffect(() => {

    const targets = entries
      .map(e => document.getElementById(e.id))
      .filter((el): el is HTMLElement => el !== null)

    if (targets.length === 0) return

    const observer = new IntersectionObserver(
      () => {
        // - re-scan every observed heading on each change rather than only the entries in the      - \\
        // -  callback: pick the last heading whose top has passed the activation line (~140px below - \\
        // -  the navbar). this keeps a section active while you read past its heading, and lights up - \\
        // -  the final short section at the very bottom where a band-based observer would miss it.   - \\
        let current = targets[0].id
        for (const t of targets) {
          if (t.getBoundingClientRect().top <= 140) current = t.id
          else break
        }
        set_active(prev => (prev === current ? prev : current))
      },
      { rootMargin: '0px 0px -60% 0px', threshold: [0, 1] },
    )

    targets.forEach(t => observer.observe(t))
    return () => observer.disconnect()

  }, [entries])

  // - shared TOC list, reused by the desktop sidebar and the mobile <details> disclosure. - \\
  const toc_list = (
    <ul className="space-y-1">
      {entries.map(e => {

        const is_active = active === e.id

        return (
          <li key={e.id}>
            <a
              href        ={`#${e.id}`}
              aria-current={is_active ? 'location' : undefined}
              onClick     ={ev => {
                ev.preventDefault()
                scroll_to_section(e.id)
                if (details_ref.current) details_ref.current.open = false
              }}
              className   ={[
                'block py-1 text-[12.5px] leading-snug transition-colors',
                e.child ? 'pl-5' : '',
                is_active ? 'text-white' : 'text-white/40 hover:text-white/70',
              ].join(' ')}
            >
              <span className="tabular-nums text-white/30">{e.number}</span> {e.title}
            </a>
          </li>
        )

      })}
    </ul>
  )

  return (
    <>
      {/* DECORATIVE BLUEPRINT FRAME — vertical rails run the full height of the document (hero + body) */}
      {/* with corner crosshairs, in the style of vercel.com/legal. all decoration is aria-hidden.       */}
      <div className="relative mx-auto max-w-6xl">

        {/* navbar clearance — a real-height spacer so the framed region (and its absolute rail / grid  */}
        {/* layers) begins BELOW the fixed navbar instead of running up behind it. */}
        <div aria-hidden className="h-24 sm:h-28" />

        {/* FRAMED REGION — vertical rails span this whole block (hero + body); crosshairs at the bottom. */}
        <div className="relative">

          {/* full-height vertical rails + a single crosshair at the bottom-right of the frame. hidden  */}
          {/* on phones, where the rails would hug the screen edges. */}
          <div aria-hidden className="pointer-events-none absolute inset-0 z-10 hidden sm:block">
            <span className="absolute inset-y-0 left-0  w-px bg-white/[0.10]" />
            <span className="absolute inset-y-0 right-0 w-px bg-white/[0.10]" />
            <GeminiMark className="right-0 bottom-0" />
          </div>

          {/* HERO — large box bounded by top/bottom hairlines with corner crosshairs, over a faint grid. */}
          <section className="relative isolate overflow-hidden border-y border-white/[0.10]">

            <div
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundImage: 'linear-gradient(to right, rgba(255,255,255,0.08) 1.5px, transparent 1.5px), linear-gradient(to bottom, rgba(255,255,255,0.08) 1.5px, transparent 1.5px)',
                backgroundSize : '76px 76px',
                maskImage      : 'radial-gradient(ellipse 80% 120% at 50% 50%, #000 30%, transparent 100%)',
                WebkitMaskImage: 'radial-gradient(ellipse 80% 120% at 50% 50%, #000 30%, transparent 100%)',
              }}
            />

            <div aria-hidden className="pointer-events-none absolute inset-0 z-10 hidden sm:block">
              <PlusMark className="left-0  top-0"    />
              <PlusMark className="right-0 top-0"    />
              <PlusMark className="left-0  bottom-0" />
              <PlusMark className="right-0 bottom-0" />
            </div>

            <div className="relative px-6 py-28 text-center sm:py-32">
              <h1 className="font-normal text-4xl text-white sm:text-5xl md:text-6xl" style={{ letterSpacing: '-1.5px', lineHeight: 1.05 }}>
                {doc.title}
              </h1>
              <div className="mt-6 flex flex-wrap justify-center gap-x-6 gap-y-1 text-[12.5px] text-white/45">
                <span>Last updated {doc.updated}</span>
                {doc.effective && <span>Effective {doc.effective}</span>}
              </div>
            </div>

          </section>

        {/* BODY */}
        <div className="relative px-6 pt-14 pb-24 sm:px-10">
          <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_240px] lg:gap-16">

          {/* READING COLUMN */}
          <main className="max-w-3xl">

            {/* mobile TOC — collapsible "On this page". hidden on lg+ where the sidebar shows. */}
            <details ref={details_ref} className="group mb-8 rounded-2xl border border-white/[0.08] bg-white/[0.02] lg:hidden">
              <summary className="flex cursor-pointer items-center justify-between px-4 py-3 text-[13px] font-medium text-white/75 [&::-webkit-details-marker]:hidden">
                On this page
                <AltArrowDown size={15} weight="Bold" className="text-white/40 transition-transform group-open:rotate-180" />
              </summary>
              <nav className="px-4 pb-4 pt-1">{toc_list}</nav>
            </details>

            {/* intro blocks, before section 1. */}
            {doc.intro && (
              <div className="pb-2">
                {doc.intro.map((b, i) => <LegalBlock key={i} block={b} />)}
              </div>
            )}

            <div className="mt-10 space-y-12">
              {doc.sections.map(s => <LegalSectionBlock key={s.id} section={s} />)}
            </div>

          </main>

          {/* DESKTOP TOC — sticky, numbered, scroll-spy. */}
          <aside className="hidden lg:block">
            <nav className="sticky top-28 self-start">
              <div className="mb-3 text-[12.5px] font-medium text-white">On this page</div>
              {toc_list}
            </nav>
          </aside>

          </div>

        </div>

        </div>

      </div>

      <MarketingFooterMini />
    </>
  )

}
