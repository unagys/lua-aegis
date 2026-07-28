'use client'

import Link        from 'next/link'
import { motion } from 'motion/react'
import {
  ArrowRight,
  Key,
  ShieldCheck,
  CodeSquare,
  FolderWithFiles,
  Server,
  Link            as LinkIcon,
  UserBlockRounded,
  Crown,
  Infinity        as InfinityIcon,
  Bolt,
  HeadphonesRound,
  Shop,
}                                                from '@solar-icons/react'
import { MARKETING_PRICING }                     from '@/lib/marketing_content'
import type { MarketingPricingFeatureIcon }      from '@/lib/marketing_content'
import { PLAN_PRICING }                          from '@/lib/pricing'
import { cn }                                    from '@/lib/utils'

// - section 6 — "pick your plan" pricing grid. matches the vercel pricing pattern: borderless tier  - \\
// -  cards in a 4-col grid, separated by vertical dividers only, framed top + bottom by a single       - \\
// -  horizontal line. "Popular" tab anchored on the top edge of the highlighted (Pro+) column,         - \\
// -  bg-black so it visually interrupts the top border.                                                 - \\
// -  on mobile/sm the grid stacks (1 col / 2 cols) and dividers switch axis accordingly.                - \\

const __viewport     = { once: true, amount: 0.1 } as const
const __ease_smooth  : [number, number, number, number] = [0.22, 1, 0.36, 1]

const __line_variants = {
  hidden  : { opacity: 0, y: 18, filter: 'blur(4px)' },
  visible : { opacity: 1, y: 0,  filter: 'blur(0px)' },
}

// - icon registry — string keys in the data file map to the actual solar-icons components here.    - \\
// -  keeps marketing_content.ts free of react component imports while still letting the data layer    - \\
// -  declare which icon a feature row carries.                                                          - \\
const __feature_icon_map = {
  key         : Key,
  shield      : ShieldCheck,
  code        : CodeSquare,
  folder      : FolderWithFiles,
  server      : Server,
  link        : LinkIcon,
  'user-block': UserBlockRounded,
  crown       : Crown,
  infinity    : InfinityIcon,
  bolt        : Bolt,
  headphones  : HeadphonesRound,
  shop        : Shop,
} satisfies Record<MarketingPricingFeatureIcon, unknown>

/**
 * @description landing-page section 6 — pricing tiers grid (Starter / Pro / Pro+ / Max)
 * @returns {JSX.Element}
 */
export function MarketingPricingSection() {

  const { headline_line1, headline_line2, subhead, tiers } = MARKETING_PRICING

  return (
    <section id="pricing" className="relative isolate overflow-hidden pt-10 pb-16 sm:pt-14 sm:pb-20 lg:pt-16 lg:pb-24">

      <div className="mx-auto max-w-6xl px-6">

        {/* !!! HEADER !!! */}

        <div className="max-w-2xl text-left">

          <motion.h2
            initial     ="hidden"
            whileInView ="visible"
            viewport    ={__viewport}
            transition  ={{ delayChildren: 0.1, staggerChildren: 0.14 }}
            className   ="font-normal text-4xl text-white sm:text-5xl md:text-6xl"
            style       ={{ letterSpacing: '-1.5px', lineHeight: 1.05 }}
          >
            <motion.span
              variants    ={__line_variants}
              transition  ={{ duration: 0.95, ease: __ease_smooth }}
              className   ="block"
            >
              {headline_line1}
            </motion.span>
            <motion.span
              variants    ={__line_variants}
              transition  ={{ duration: 0.95, ease: __ease_smooth }}
              className   ="block"
            >
              {headline_line2}
            </motion.span>
          </motion.h2>

          <motion.p
            initial     ={{ opacity: 0, y: 12, filter: 'blur(4px)' }}
            whileInView ={{ opacity: 1, y: 0,  filter: 'blur(0px)' }}
            viewport    ={__viewport}
            transition  ={{ delay: 0.45, duration: 0.85, ease: __ease_smooth }}
            className   ="mt-5 max-w-xl text-pretty text-[14.5px] leading-[1.55] text-white/55 sm:mt-6 sm:text-[15px]"
            style       ={{ letterSpacing: '-0.3px' }}
          >
            {subhead}
          </motion.p>

        </div>

        {/* !!! TIER GRID !!! */}

        <div className="relative mt-14 sm:mt-20 lg:mt-24">

          {/* - top "ruler tick" decoration above the cards. tiny vertical hatches every 14px, faded  - */}
          {/* -  bottom-up so they only hint at the top edge of the grid.                              - */}
          <div
            aria-hidden ="true"
            className   ="pointer-events-none absolute inset-x-0 -top-2 h-2 hidden lg:block"
            style       ={{
              backgroundImage: 'repeating-linear-gradient(90deg, rgba(255,255,255,0.12) 0 1px, transparent 1px 14px)',
              WebkitMaskImage: 'linear-gradient(to bottom, transparent 0%, black 100%)',
              maskImage      : 'linear-gradient(to bottom, transparent 0%, black 100%)',
            }}
          />

          {/* - the grid itself: borderless cells, vertical dividers only on lg, top+bottom horizontal - */}
          {/* -  border-y wrapping the whole row. on sm/mobile dividers switch axis to horizontal.     - */}
          <div className="grid grid-cols-1 border-white/[0.08] border-y sm:grid-cols-2 lg:grid-cols-4">

            {tiers.map((tier, idx) => {

              // - paid tiers read the discounted + pre-discount price from PLAN_PRICING; Free (no plan) - \\
              // -  keeps its own $0 / "Free" copy from the marketing data.                               - \\
              const price = tier.plan ? PLAN_PRICING[tier.plan] : null

              // - mobile (1 col): row-divider only (border-t).                                       - \\
              // - sm (2 col): idx 1 → left, idx 2 → top, idx 3 → top + left.                          - \\
              // - lg (4 col): idx 1,2,3 → left, no top.                                                - \\
              const cell_borders = cn(
                idx === 1 && 'border-t border-white/[0.08] sm:border-t-0 sm:border-l',
                idx === 2 && 'border-t border-white/[0.08] lg:border-t-0 lg:border-l',
                idx === 3 && 'border-t border-white/[0.08] sm:border-l lg:border-t-0',
              )

              return (
                <motion.div
                  key         ={tier.name}
                  initial     ={{ opacity: 0, y: 20, filter: 'blur(4px)' }}
                  whileInView ={{ opacity: 1, y: 0,  filter: 'blur(0px)' }}
                  viewport    ={__viewport}
                  transition  ={{ delay: 0.2 + idx * 0.1, duration: 0.8, ease: __ease_smooth }}
                  className   ={cn(
                    'relative flex flex-col p-6 sm:p-7 lg:p-6',
                    cell_borders,
                  )}
                >

                  {/* - "Popular" tab — anchored on the top edge of the highlighted column.       - */}
                  {/* -  bg-black + sits half-above the top border so it visually breaks the line. - */}
                  {tier.highlighted && (
                    <div className="-translate-x-1/2 -translate-y-1/2 pointer-events-none absolute top-0 left-1/2 z-10 rounded-md border border-white/[0.1] bg-black px-2.5 py-1 font-medium text-[10.5px] text-white">
                      Popular
                    </div>
                  )}

                  {/* - tier name + description. - */}
                  <h3
                    className ="font-medium text-2xl text-white"
                    style     ={{ letterSpacing: '-0.6px' }}
                  >
                    {tier.name}
                  </h3>

                  <p className="mt-3 text-pretty text-[13.5px] text-white/55 leading-[1.5]">
                    {tier.description}
                  </p>

                  {/* - price line: discounted USD prominent (pre-discount struck-through), IDR sub below. - */}
                  {/* -  Free has no plan → shows its own $0 / "Free" copy with no discount treatment.      - */}
                  <div className="mt-5">
                    <div className="flex items-baseline gap-1.5">
                      {price && (
                        <span className="text-[14px] text-white/35 line-through" style={{ letterSpacing: '-0.5px' }}>
                          ${price.usd_original}
                        </span>
                      )}
                      <span
                        className ="font-medium text-3xl text-white"
                        style     ={{ letterSpacing: '-1px' }}
                      >
                        ${price ? price.usd : tier.price_usd}
                      </span>
                      <span className="text-[13px] text-white/45">/month</span>
                    </div>
                    <div className="mt-1 text-[12px] text-white/35">
                      {price ? (
                        <>
                          ≈ <span className="line-through">{price.idr_original}</span>{' '}
                          <span className="text-emerald-400/90">{price.idr}</span> / bulan
                        </>
                      ) : (
                        <>≈ {tier.price_idr} / bulan</>
                      )}
                    </div>
                  </div>

                  {/* - inheritance line — "All Starter features, plus:" etc. shown on tiers 2-4. - */}
                  {tier.inherits_from && (
                    <p className="mt-7 text-[13px] text-white/65">{tier.inherits_from}</p>
                  )}

                  {/* - features list. flex-1 pushes the CTA to the bottom across all tiers. - */}
                  <ul className={cn('flex flex-1 flex-col gap-3', tier.inherits_from ? 'mt-4' : 'mt-7')}>
                    {tier.features.map(feature => {

                      const Icon = __feature_icon_map[feature.icon]

                      return (
                        <li key={feature.label} className="flex items-start gap-3">
                          <Icon size={17} color="currentColor" className="mt-0.5 shrink-0 text-white/55" />
                          <span className="text-[13.5px] text-white/85 leading-[1.4]">{feature.label}</span>
                        </li>
                      )

                    })}
                  </ul>

                  {/* - CTA button at the bottom of the card. variant defines pill style. - */}
                  <div className="mt-8">
                    <Link
                      href      ={tier.cta_href}
                      className ={cn(
                        'group inline-flex h-10 w-full items-center justify-between gap-1.5 rounded-full px-5 font-medium text-[13px] transition-colors',
                        tier.cta_variant === 'emerald' && 'bg-emerald-400 text-black hover:bg-emerald-400/90',
                        tier.cta_variant === 'white'   && 'bg-white text-black hover:bg-white/90',
                        tier.cta_variant === 'ghost'   && 'border border-white/[0.12] bg-transparent text-white/85 hover:bg-white/[0.04] hover:text-white',
                      )}
                    >
                      <span className="text-nowrap">{tier.cta_label}</span>
                      <ArrowRight size={13} color="currentColor" weight="Linear" className="transition-transform group-hover:translate-x-0.5" />
                    </Link>
                  </div>

                </motion.div>
              )

            })}

          </div>

        </div>

      </div>

    </section>
  )

}
