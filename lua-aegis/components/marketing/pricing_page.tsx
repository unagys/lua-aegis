'use client'

import Link        from 'next/link'
import { motion }  from 'motion/react'
import {
  ArrowRight,
  CheckCircle,
}                                                from '@solar-icons/react'
import {
  MARKETING_PRICING,
  MARKETING_PRICING_COMPARISON,
}                                                from '@/lib/marketing_content'
import type {
  MarketingComparisonCell,
  MarketingPricingTier,
}                                                from '@/lib/marketing_content'
import { PLAN_PRICING }                          from '@/lib/pricing'
import { cn }                                    from '@/lib/utils'

// - dedicated `/pricing` layout — header, then a row of tier cards each sitting on a soft gradient  - \\
// -  glass glow (emerald for the recommended tier, gold for Max, faint white for the rest), a          - \\
// -  reassurance strip, then a side-by-side comparison table. data comes from MARKETING_PRICING(+        - \\
// -  _COMPARISON); we sell through Discord so every CTA points there, no self-serve billing implied.     - \\

const __viewport = { once: true, amount: 0.15 } as const
const __ease     : [number, number, number, number] = [0.22, 1, 0.36, 1]

const __reassurances = ['Upgrade anytime', 'No lock-in', 'Activated via Discord']

// - per-tier accent. highlighted tier (Pro+) reads emerald; the top tier (Max) reads gold; the     - \\
// -  rest stay neutral. one place decides border / cta / check / header colour so the cards and the    - \\
// -  table column for a tier always agree.                                                              - \\
type accent_kind = 'neutral' | 'emerald' | 'gold'

/**
 * @description resolve the accent treatment for a pricing tier
 * @param {MarketingPricingTier} tier - the tier to classify
 * @returns {accent_kind} the accent key driving border / cta / check colours
 */
function accent_of(tier: MarketingPricingTier): accent_kind {

  if (tier.highlighted)     return 'emerald'
  if (tier.name === 'Max')  return 'gold'

  return 'neutral'
}

// - the "gradient glass behind the frame" — a blurred radial bloom that sits a touch outside the    - \\
// -  card edge so colour bleeds out from under it. brightens on hover.                                  - \\
const __glow_behind: Record<accent_kind, string> = {
  neutral: 'bg-[radial-gradient(120%_70%_at_50%_0%,rgba(255,255,255,0.05),transparent_64%)]',
  emerald: 'bg-[radial-gradient(120%_78%_at_50%_0%,rgba(52,211,153,0.22),transparent_62%)]',
  gold   : 'bg-[radial-gradient(120%_78%_at_50%_0%,rgba(251,211,141,0.18),transparent_62%)]',
}

// - the glass surface itself — translucent dark tinted toward the accent hue, with a hairline border. - \\
const __surface: Record<accent_kind, string> = {
  neutral: 'border-white/[0.08] bg-[#0b0b0d]/75',
  emerald: 'border-emerald-400/25 bg-[#0a0d0b]/75',
  gold   : 'border-amber-300/20 bg-[#0d0b08]/75',
}

// - inner top sheen — a faint accent wash near the card's top edge, sells the "lit from within" read. - \\
const __inner_sheen: Record<accent_kind, string> = {
  neutral: 'bg-[radial-gradient(100%_56%_at_50%_0%,rgba(255,255,255,0.04),transparent_72%)]',
  emerald: 'bg-[radial-gradient(100%_62%_at_50%_0%,rgba(52,211,153,0.13),transparent_72%)]',
  gold   : 'bg-[radial-gradient(100%_62%_at_50%_0%,rgba(251,211,141,0.11),transparent_72%)]',
}

const __cta_style: Record<accent_kind, string> = {
  neutral: 'border border-white/[0.12] bg-transparent text-white/85 hover:bg-white/[0.05] hover:text-white',
  emerald: 'bg-emerald-400 text-black hover:bg-emerald-400/90',
  gold   : 'bg-amber-300 text-black hover:bg-amber-300/90',
}

const __check_color: Record<accent_kind, string> = {
  neutral: 'text-emerald-400/55',
  emerald: 'text-emerald-400',
  gold   : 'text-amber-300',
}

const __column_text: Record<accent_kind, string> = {
  neutral: 'text-white/70',
  emerald: 'text-emerald-400',
  gold   : 'text-amber-300',
}

// - faint vertical band behind the recommended column so it reads as the same tier as its card. - \\
const __column_bg: Record<accent_kind, string> = {
  neutral: '',
  emerald: 'bg-emerald-400/[0.045]',
  gold   : '',
}

/**
 * @description render a single comparison-table cell — string value, included check, or a dash
 * @param {MarketingComparisonCell} value - the cell value from the comparison matrix
 * @param {accent_kind} accent - the owning column's accent
 * @returns {JSX.Element}
 */
function ComparisonCell({ value, accent }: { value: MarketingComparisonCell; accent: accent_kind }) {

  if (typeof value === 'string') {
    return <span className={cn('text-[13px] tabular-nums', __column_text[accent])}>{value}</span>
  }

  if (value) {
    return <CheckCircle size={17} color="currentColor" weight="Bold" className={cn('mx-auto', __check_color[accent])} />
  }

  return <span className="text-white/25">—</span>
}

/**
 * @description `/pricing` page body — tier cards + reassurance strip + feature comparison table
 * @returns {JSX.Element}
 */
export function MarketingPricingPage() {

  const { headline_line1, headline_line2, subhead, tiers } = MARKETING_PRICING
  const { taglines, rows }                                 = MARKETING_PRICING_COMPARISON

  return (
    <section id="pricing" className="relative isolate overflow-hidden pb-20 sm:pb-28">

      <div className="mx-auto max-w-6xl px-6">

        {/* !!! HEADER !!! */}

        <div className="max-w-2xl">

          <motion.h1
            initial     ={{ opacity: 0, y: 16, filter: 'blur(4px)' }}
            animate     ={{ opacity: 1, y: 0,  filter: 'blur(0px)' }}
            transition  ={{ duration: 0.9, ease: __ease }}
            className   ="font-normal text-4xl text-white sm:text-5xl"
            style       ={{ letterSpacing: '-1.5px', lineHeight: 1.05 }}
          >
            {headline_line1}{' '}
            <span className="text-white/45">{headline_line2}</span>
          </motion.h1>

          <motion.p
            initial     ={{ opacity: 0, y: 12, filter: 'blur(4px)' }}
            animate     ={{ opacity: 1, y: 0,  filter: 'blur(0px)' }}
            transition  ={{ delay: 0.12, duration: 0.85, ease: __ease }}
            className   ="mt-5 max-w-xl text-pretty text-[14.5px] leading-[1.55] text-white/55 sm:text-[15px]"
            style       ={{ letterSpacing: '-0.3px' }}
          >
            {subhead}
          </motion.p>

        </div>

        {/* !!! TIER CARDS — each frame floats on its own gradient-glass glow !!! */}

        <div className="mt-12 grid grid-cols-1 gap-5 sm:mt-14 sm:grid-cols-2 lg:grid-cols-4">

          {tiers.map((tier, idx) => {

            const accent = accent_of(tier)
            // - paid tiers pull the discounted + pre-discount price from PLAN_PRICING; Free stays $0. - \\
            const price  = tier.plan ? PLAN_PRICING[tier.plan] : null

            return (
              <motion.div
                key         ={tier.name}
                initial     ={{ opacity: 0, y: 22, filter: 'blur(5px)' }}
                whileInView ={{ opacity: 1, y: 0,  filter: 'blur(0px)' }}
                viewport    ={__viewport}
                transition  ={{ delay: idx * 0.07, duration: 0.7, ease: __ease }}
                className   ="group/card relative"
              >

                {/* - gradient glass behind the frame — blurred bloom bleeding past the card edge - */}
                <div
                  aria-hidden ="true"
                  className   ={cn(
                    'pointer-events-none absolute -inset-3 rounded-[2rem] opacity-80 blur-2xl transition-opacity duration-300 group-hover/card:opacity-100',
                    __glow_behind[accent],
                  )}
                />

                {/* - the glass card itself. clip-path (not just overflow+radius) so the backdrop-blur - */}
                {/* -  actually respects the rounded corners — Chrome/Safari square them off otherwise. - */}
                <div className={cn('relative flex h-full flex-col overflow-hidden rounded-3xl border p-6 backdrop-blur-xl [clip-path:inset(0_round_1.5rem)] sm:p-7', __surface[accent])}>

                  {/* - lit-from-within sheen near the top edge - */}
                  <div aria-hidden="true" className={cn('pointer-events-none absolute inset-x-0 top-0 h-40', __inner_sheen[accent])} />

                  <div className="relative flex flex-1 flex-col">

                    {/* - name + recommended badge (highlighted tier only) - */}
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="font-medium text-xl text-white" style={{ letterSpacing: '-0.5px' }}>
                        {tier.name}
                      </h3>
                      {accent === 'emerald' && (
                        <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-0.5 text-[10.5px] font-medium text-emerald-300">
                          Recommended
                        </span>
                      )}
                    </div>

                    <p className="mt-2.5 text-pretty text-[13px] leading-[1.5] text-white/50">
                      {tier.description}
                    </p>

                    {/* - price block — discounted price big, pre-discount struck-through (Free: $0). - */}
                    <div className="mt-6">
                      <div className="flex items-baseline gap-1.5">
                        {price && (
                          <span className="text-[15px] text-white/35 line-through" style={{ letterSpacing: '-0.5px' }}>
                            ${price.usd_original}
                          </span>
                        )}
                        <span className="font-medium text-4xl text-white" style={{ letterSpacing: '-1.5px' }}>
                          ${price ? price.usd : tier.price_usd}
                        </span>
                        <span className="text-[13px] text-white/40">/ month</span>
                      </div>
                      <div className="mt-1.5 text-[12px] text-white/35">
                        {price ? (
                          <>
                            ≈ <span className="line-through">{price.idr_original}</span>{' '}
                            <span className={__column_text[accent]}>{price.idr}</span> / bulan
                          </>
                        ) : (
                          <>≈ {tier.price_idr} / bulan</>
                        )}
                      </div>
                    </div>

                    {/* - inheritance line (Pro / Pro+ / Max) - */}
                    {tier.inherits_from && (
                      <p className="mt-6 text-[12.5px] text-white/65">{tier.inherits_from}</p>
                    )}

                    {/* - feature list — flex-1 keeps every CTA aligned to the card bottom - */}
                    <ul className={cn('flex flex-1 flex-col gap-2.5', tier.inherits_from ? 'mt-3.5' : 'mt-6')}>
                      {tier.features.map(feature => (
                        <li key={feature.label} className="flex items-start gap-2.5">
                          <CheckCircle size={16} color="currentColor" weight="Bold" className={cn('mt-0.5 shrink-0', __check_color[accent])} />
                          <span className="text-[13px] leading-[1.4] text-white/80">{feature.label}</span>
                        </li>
                      ))}
                    </ul>

                    {/* - CTA → Discord - */}
                    <div className="mt-8">
                      <Link
                        href      ={tier.cta_href}
                        className ={cn(
                          'group/cta inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full px-5 font-medium text-[13px] transition-[scale,background-color,border-color,color] duration-150 active:scale-[0.98]',
                          __cta_style[accent],
                        )}
                      >
                        <span className="text-nowrap">{tier.cta_label}</span>
                        <ArrowRight size={17} color="currentColor" weight="Linear" className="transition-[translate] duration-150 group-hover/cta:translate-x-0.5" />
                      </Link>
                    </div>

                  </div>

                </div>

              </motion.div>
            )

          })}

        </div>

        {/* !!! REASSURANCE STRIP !!! */}

        <div className="mt-7 flex flex-wrap items-center justify-center gap-x-7 gap-y-2">
          {__reassurances.map(item => (
            <span key={item} className="inline-flex items-center gap-1.5 text-[12.5px] text-white/45">
              <CheckCircle size={14} color="currentColor" weight="Bold" className="text-emerald-400/70" />
              {item}
            </span>
          ))}
        </div>

        {/* !!! COMPARISON TABLE !!! */}

        <div className="mt-24">

          <h2 className="font-medium text-2xl text-white" style={{ letterSpacing: '-0.6px' }}>
            Every tier, line by line
          </h2>
          <p className="mt-2 text-[13.5px] text-white/50">The exact ceilings on each plan, so you can size up before you commit.</p>

          <div className="mt-7 overflow-hidden rounded-[1.75rem] border border-white/[0.08] bg-[#0a0a0c]">
            <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse">

              <colgroup>
                <col className="w-[34%]" />
                <col span={4} className="w-[16.5%]" />
              </colgroup>

              <thead>
                <tr>
                  <th className="px-6 pb-4 pt-5 text-left text-[14px] font-medium text-white/55">What you get</th>
                  {tiers.map((tier, i) => {
                    const accent = accent_of(tier)
                    return (
                      <th
                        key       ={tier.name}
                        className ={cn(
                          'px-4 pb-4 pt-5 text-center',
                          __column_bg[accent],
                          accent === 'emerald' && 'shadow-[inset_0_2px_0_0_rgba(52,211,153,0.45)]',
                        )}
                      >
                        <div className={cn('text-[14px] font-medium', __column_text[accent])}>{tier.name}</div>
                        <div className="mt-0.5 text-[11px] font-normal text-white/35">{taglines[i]}</div>
                      </th>
                    )
                  })}
                </tr>
              </thead>

              <tbody>
                {rows.map(row => (
                  <tr key={row.label} className="border-white/[0.05] border-t">
                    <td className="px-6 py-4 text-left text-[13px] text-white/75">{row.label}</td>
                    {row.values.map((value, i) => {
                      const accent = accent_of(tiers[i])
                      return (
                        <td key={i} className={cn('px-4 py-4 text-center', __column_bg[accent])}>
                          <ComparisonCell value={value} accent={accent} />
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>

            </table>
            </div>
          </div>

        </div>

      </div>

    </section>
  )

}
