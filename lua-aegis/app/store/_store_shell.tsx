'use client'

// - storefront shell. wraps the shared login split and swaps the painting's Terms / Privacy links for the - \\
// - SELLER's own copy when they wrote any: clicking one slides that doc into the left panel instead of     - \\
// - navigating away, the same in-panel swap the login uses for its ToS gate. no custom copy → the links    - \\
// - stay pointed at the platform /terms + /privacy-policy.                                                 - \\

import { useCallback, useEffect, useState } from 'react'
import { useParams, useSearchParams }       from 'next/navigation'
import { motion, AnimatePresence,
         useReducedMotion }                 from 'motion/react'
import { ArrowLeft }                        from '@solar-icons/react'
import { ScrollShadow }                     from '@heroui/react'
import { AuthShell, AuthHeading,
         __t_sub, __t_faint,
         __legal_link_cls }                 from '@/app/(auth)/_auth_shell'
import { public_asset_path }                from '@/lib/public_asset_url'

type doc_kind = 'tos' | 'privacy'

interface legal_copy { tos: string | null; privacy: string | null }
interface brand_copy { name: string | null; product: string | null; logo_url: string | null; banner_url: string | null }

const __ease_cls = 'ease-[cubic-bezier(0.32,0.72,0,1)]'
// - shown when the owner named their hub but hasn't uploaded a logo, so the lockup never reads as a bare - \\
// - line of text. reuses a shipped avatar template rather than inventing a storefront-only asset.        - \\
const __fallback_logo = public_asset_path('/assets/avatar/template/2.png')
const __titles: Record<doc_kind, string> = { tos: 'Terms of Service', privacy: 'Privacy Policy' }

/**
 * @description the public store shell — login split with no Lua Aegis headline, plus an in-panel slide
 *   for the seller's own legal docs.
 * @param {{ children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
export function StoreShell({ children }: { children: React.ReactNode }) {

  const params        = useParams()
  const search        = useSearchParams()
  const reduce_motion = useReducedMotion()
  // - only the /store/[account_uuid] routes know which seller this is; /store/claim/[token] doesn't, so - \\
  // - it keeps the platform links. - \\
  const account = typeof params?.account_uuid === 'string' ? params.account_uuid : ''
  // - the owner's preview link opens a store that isn't published yet; the branding call needs the same - \\
  // - token or the panel renders around an empty shell. - \\
  const preview = search?.get('preview') ?? ''

  const [copy,  set_copy]  = useState<legal_copy>({ tos: null, privacy: null })
  const [brand, set_brand] = useState<brand_copy>({ name: null, product: null, logo_url: null, banner_url: null })
  const [doc,   set_doc]   = useState<doc_kind | null>(null)

  useEffect(() => {
    if (!account) return
    fetch(`/api/v3/store/s/${account}/shell${preview ? `?preview=${encodeURIComponent(preview)}` : ''}`)
      .then(r => r.json())
      .then(json => {
        if (!json?.success) return
        set_copy({ tos: json.data.legal?.tos ?? null, privacy: json.data.legal?.privacy ?? null })
        set_brand({
          name      : json.data.brand?.name ?? null,
          product   : json.data.brand?.product ?? null,
          logo_url  : json.data.brand?.logo_url ?? null,
          banner_url: json.data.brand?.banner_url ?? null,
        })
      })
      .catch(() => {})
  }, [account, preview])

  const close = useCallback(() => set_doc(null), [])

  // - Esc backs out of the doc, matching every other overlay on the app. - \\
  useEffect(() => {
    if (!doc) return
    const on_key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', on_key)
    return () => window.removeEventListener('keydown', on_key)
  }, [doc, close])

  // - GPU-only slide (opacity + x). no blur: a CSS filter can strand at its initial value when motion - \\
  // - mounts inside a streamed boundary. - \\
  const slide = {
    initial   : reduce_motion ? { opacity: 0 } : { opacity: 0, x: 14 },
    animate   : reduce_motion ? { opacity: 1 } : { opacity: 1, x: 0 },
    exit      : reduce_motion ? { opacity: 0 } : { opacity: 0, x: -10 },
    transition: { duration: reduce_motion ? 0.18 : 0.28, ease: [0.16, 1, 0.3, 1] as [number, number, number, number] },
  }

  const legal_link = (kind: doc_kind, href: string) => (
    copy[kind]
      ? <button type="button" onClick={() => set_doc(kind)} className={__legal_link_cls}>{__titles[kind]}</button>
      : <a href={href} className={__legal_link_cls}>{__titles[kind]}</a>
  )

  // - a seller who published nothing silently borrows the platform's docs. the buyer pays the seller, so - \\
  // - the substitution is stated instead of hiding behind an identically labelled link.                  - \\
  const legal_fallback = !!account && (!copy.tos || !copy.privacy)

  // - the seller's lockup takes the painting's headline slot. inner spans reset the slot's 56px/-2px    - \\
  // - display type — nothing renders when the owner set no branding, leaving the plain painting.        - \\
  const lockup = (brand.name || brand.product || brand.logo_url) ? (
    <span className="flex flex-col gap-2.5 tracking-normal">
      <span className="flex items-center gap-3">
        {/* - plain <img>: the logo is user-supplied and served off the R2 domain, so it skips next/image - */}
        {/* - optimisation (no remotePatterns entry needed for a per-seller host path).                    - */}
        {/* - sized to sit just under the name's cap height so the two read as one lockup.                 - */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={brand.logo_url || __fallback_logo} alt=""
          className="h-8 w-8 sm:h-10 sm:w-10 shrink-0 rounded-full object-cover ring-1 ring-white/20 shadow-[0_2px_18px_rgba(0,0,0,0.35)]"
        />
        {brand.name && <span className="block text-[30px] sm:text-[40px] leading-[1.05] tracking-[-1.5px]">{brand.name}</span>}
      </span>
      {brand.product && <span className="block text-[15px] sm:text-[17px] font-normal text-white/60">{brand.product}</span>}
    </span>
  ) : null

  return (
    <AuthShell
      headline={lockup}
      painting={brand.banner_url}
      legal={
        <>
          {legal_link('tos', '/terms')}
          <span className="text-white/30">·</span>
          {legal_link('privacy', '/privacy-policy')}
          {legal_fallback && (
            <span className="block w-full pt-1.5 text-[12px] leading-snug text-white/70">
              Shown documents are Lua Aegis platform terms — this seller has not published their own.
            </span>
          )}
        </>
      }
    >
      {/* - the page stays MOUNTED behind the doc — hiding rather than unmounting keeps the buyer's - */}
      {/* - selected plan and typed promo code intact when they come back.                          - */}
      <div className={doc ? 'hidden' : undefined}>{children}</div>

      <AnimatePresence mode="wait" initial={false}>
        {doc && (
          <motion.div key={doc} initial={slide.initial} animate={slide.animate} exit={slide.exit} transition={slide.transition}>
            <button
              type="button" onClick={close}
              className={`mb-4 flex items-center gap-1.5 text-[12px] transition-[transform,color] duration-150 ${__ease_cls} active:scale-[0.98] ${__t_sub} hover:text-[#1b1b1b] rdark:hover:text-white/80`}
            >
              <ArrowLeft size={14} color="currentColor" weight="Linear" />
              Back
            </button>

            <AuthHeading title={__titles[doc]} subtitle="Set by the seller of this store." />

            <ScrollShadow hideScrollBar className="max-h-[46dvh]">
              {/* - plain text only: a seller's copy is never parsed as markup, so it can't smuggle - */}
              {/* - links or HTML onto the checkout page.                                           - */}
              <p className={`whitespace-pre-wrap text-[13px] leading-relaxed ${__t_sub}`}>{copy[doc]}</p>
            </ScrollShadow>

            <p className={`mt-5 text-[11px] ${__t_faint}`}>
              This store is operated by an independent seller. Lua Aegis hosts the page but is not a party to your purchase.
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </AuthShell>
  )

}
