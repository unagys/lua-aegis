'use client'

import Link             from 'next/link'
import { useRouter }    from 'next/navigation'
import { AltArrowLeft } from '@solar-icons/react'
import { AegisLogo }    from '@/components/icons/aegis_logo'

// - shared chrome for the ad-reward legal pages (privacy + terms). dark scene that matches the   - \\
// - reward landing topbar, a centered reading column, and a footer that cross-links the two       - \\
// - documents. content is passed in as children built from the LegalSection / LegalText /          - \\
// - LegalList primitives below so both pages render with identical type + spacing.                 - \\

const __scene_bg = 'bg-[#0f0f0f]'

/**
 * @description page shell for an ad-reward legal document — topbar, back action, reading column, footer.
 * @param {{ title: string; updated: string; children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
export function LegalShell({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {

  const router = useRouter()

  return (
    <div className={`min-h-screen w-full ${__scene_bg} text-white flex flex-col`}>

      {/* TOPBAR — brand only, flat + transparent so it reads as the same surface as the reward page. */}
      <header className="sticky top-0 z-20">
        <div className="max-w-2xl mx-auto px-6 h-14 flex items-center">
          <div className="flex items-center gap-2.5 min-w-0">
            <AegisLogo className="w-4 h-4 text-white/85 shrink-0" />
            <span className="text-[13.5px] font-medium text-white/85 truncate" style={{ letterSpacing: '-0.3px' }}>
              Lua Aegis
            </span>
          </div>
        </div>
      </header>

      {/* READING COLUMN */}
      <main className="flex-1">
        <div className="max-w-2xl mx-auto px-6 pt-2 pb-16">

          {/* back — returns to wherever the visitor came from (their reward page). */}
          <button
            onClick   ={() => router.back()}
            className ="inline-flex items-center gap-1 text-[12px] text-white/50 hover:text-white/85 transition"
          >
            <AltArrowLeft size={14} weight="Bold" /> Back
          </button>

          <h1 className="text-[24px] sm:text-[26px] font-semibold tracking-tight mt-5">{title}</h1>
          <p  className="text-[12px] text-white/35 mt-1.5">Last updated {updated}</p>

          <div className="mt-8 space-y-7">
            {children}
          </div>

        </div>
      </main>

      {/* FOOTER — cross-links the two legal docs. */}
      <footer className="border-t border-white/[0.06]">
        <div className="max-w-2xl mx-auto px-6 py-6 flex flex-col items-center gap-2.5">
          <div className="flex items-center gap-3 text-[12px]">
            <Link href="/ad-reward/privacy" className="text-white/40 hover:text-white/75 transition">Ad Privacy &amp; Security</Link>
            <span className="text-white/15">·</span>
            <Link href="/ad-reward/terms"   className="text-white/40 hover:text-white/75 transition">Ad Terms of Service</Link>
          </div>
          <p className="text-[11px] text-white/20">© 2026 Lua Aegis</p>
        </div>
      </footer>

    </div>
  )

}

/**
 * @description titled section block within a legal document.
 * @param {{ title: string; children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
export function LegalSection({ title, children }: { title: string; children: React.ReactNode }) {

  return (
    <section>
      <h2 className="text-[15px] font-semibold text-white/85 tracking-tight">{title}</h2>
      <div className="mt-2.5 space-y-3">{children}</div>
    </section>
  )

}

/**
 * @description body paragraph for a legal document.
 * @param {{ children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
export function LegalText({ children }: { children: React.ReactNode }) {

  return (
    <p className="text-[13.5px] leading-relaxed text-white/55">{children}</p>
  )

}

/**
 * @description bulleted list for a legal document.
 * @param {{ items: string[] }} props
 * @returns {JSX.Element}
 */
export function LegalList({ items }: { items: string[] }) {

  return (
    <ul className="space-y-1.5 pl-5 list-disc marker:text-white/30">
      {items.map((it, i) => (
        <li key={i} className="text-[13.5px] leading-relaxed text-white/55">{it}</li>
      ))}
    </ul>
  )

}
