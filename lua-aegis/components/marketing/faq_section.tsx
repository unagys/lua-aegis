'use client'

import { useState }                            from 'react'
import { motion, AnimatePresence }             from 'motion/react'
import { AltArrowDown }                        from '@solar-icons/react'
import { MARKETING_FAQ }                       from '@/lib/marketing_content'
import type { MarketingFAQItem }               from '@/lib/marketing_content'

// - section 7 — FAQ accordion. design follows the pricing section: borderless rows separated by    - \\
// -  thin horizontal dividers, left-aligned headline + subhead, no per-card chrome.                  - \\
// -  each item is its own collapsed/expanded state — multi-open is allowed (a reader scanning the    - \\
// -  section may want two answers side by side without a previous one snapping shut).                - \\

const __viewport     = { once: true, amount: 0.1 } as const
const __ease_smooth  : [number, number, number, number] = [0.22, 1, 0.36, 1]

const __line_variants = {
  hidden  : { opacity: 0, y: 18, filter: 'blur(4px)' },
  visible : { opacity: 1, y: 0,  filter: 'blur(0px)' },
}

/**
 * @description landing-page section 7 — FAQ accordion
 * @returns {JSX.Element}
 */
export function MarketingFAQSection() {

  const { headline_line1, headline_line2, subhead, items } = MARKETING_FAQ

  return (
    <section id="faq" className="relative isolate overflow-hidden pt-10 pb-16 sm:pt-14 sm:pb-20 lg:pt-16 lg:pb-24">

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

        {/* !!! ACCORDION !!! */}

        <div className="mt-12 max-w-3xl border-white/8 border-y sm:mt-16 lg:mt-20">
          {items.map((item, idx) => (
            <FAQRow key={item.question} item={item} index={idx} />
          ))}
        </div>

      </div>

    </section>
  )

}

// - single accordion row. controls its own open/close state. row entry is staggered by index so the - \\
// -  four FAQs don't all blur in at once when the section enters the viewport.                       - \\
function FAQRow({ item, index }: { item: MarketingFAQItem, index: number }) {

  const [open, set_open] = useState(false)

  return (
    <motion.div
      initial     ={{ opacity: 0, y: 14, filter: 'blur(3px)' }}
      whileInView ={{ opacity: 1, y: 0,  filter: 'blur(0px)' }}
      viewport    ={__viewport}
      transition  ={{ delay: 0.2 + index * 0.08, duration: 0.7, ease: __ease_smooth }}
      className   ={index > 0 ? 'border-white/8 border-t' : ''}
    >

      <button
        type      ="button"
        onClick   ={() => set_open(prev => !prev)}
        aria-expanded ={open}
        className ="flex w-full items-center justify-between gap-6 py-5 text-left transition-colors hover:text-white sm:py-6"
      >
        <span className="font-medium text-[15px] text-white sm:text-base" style={{ letterSpacing: '-0.3px' }}>
          {item.question}
        </span>
        <motion.span
          animate    ={{ rotate: open ? 180 : 0 }}
          transition ={{ duration: 0.4, ease: __ease_smooth }}
          className  ="shrink-0 text-white/55"
        >
          <AltArrowDown size={18} color="currentColor" />
        </motion.span>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key         ="answer"
            initial     ={{ height: 0, opacity: 0 }}
            animate     ={{ height: 'auto', opacity: 1 }}
            exit        ={{ height: 0, opacity: 0 }}
            transition  ={{ duration: 0.45, ease: __ease_smooth }}
            className   ="overflow-hidden"
          >
            <p className="pr-10 pb-6 text-pretty text-[14px] text-white/65 leading-[1.6] sm:text-[14.5px]" style={{ letterSpacing: '-0.2px' }}>
              {item.answer}
            </p>
          </motion.div>
        )}
      </AnimatePresence>

    </motion.div>
  )

}
