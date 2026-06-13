'use client'

import { motion }              from 'motion/react'
import { MARKETING_FAQ }       from '@/lib/marketing_content'
import type { MarketingFAQItem } from '@/lib/marketing_content'

// - section 7 — FAQ. simple static list: question + answer always visible, separated by thin        - \\
// -  dividers. no accordion / collapse — answers are short, so hiding them behind a click just adds  - \\
// -  friction. left-aligned headline, light fade-up stagger as the section enters the viewport.       - \\

const __viewport    = { once: true, amount: 0.1 } as const
const __ease_smooth : [number, number, number, number] = [0.22, 1, 0.36, 1]

const __line_variants = {
  hidden  : { opacity: 0, y: 18, filter: 'blur(4px)' },
  visible : { opacity: 1, y: 0,  filter: 'blur(0px)' },
}

/**
 * @description landing-page section 7 — static FAQ list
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
            <motion.span variants={__line_variants} transition={{ duration: 0.95, ease: __ease_smooth }} className="block">
              {headline_line1}
            </motion.span>
            <motion.span variants={__line_variants} transition={{ duration: 0.95, ease: __ease_smooth }} className="block">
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

        {/* !!! LIST !!! */}

        <div className="mt-12 max-w-3xl border-white/8 border-t sm:mt-16 lg:mt-20">
          {items.map((item, idx) => (
            <FAQItem key={item.question} item={item} index={idx} />
          ))}
        </div>

      </div>

    </section>
  )

}

// - one static Q&A. entry staggered by index so the rows don't all blur in at once. - \\
function FAQItem({ item, index }: { item: MarketingFAQItem, index: number }) {

  return (
    <motion.div
      initial     ={{ opacity: 0, y: 14, filter: 'blur(3px)' }}
      whileInView ={{ opacity: 1, y: 0,  filter: 'blur(0px)' }}
      viewport    ={__viewport}
      transition  ={{ delay: 0.2 + index * 0.08, duration: 0.7, ease: __ease_smooth }}
      className   ="border-white/8 border-b py-5 sm:py-6"
    >
      <h3 className="font-medium text-[15px] text-white sm:text-base" style={{ letterSpacing: '-0.3px' }}>
        {item.question}
      </h3>
      <p className="mt-2 max-w-2xl text-pretty text-[14px] text-white/60 leading-[1.6] sm:text-[14.5px]" style={{ letterSpacing: '-0.2px' }}>
        {item.answer}
      </p>
    </motion.div>
  )

}
