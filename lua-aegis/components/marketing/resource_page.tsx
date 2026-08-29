'use client'

import Link                         from 'next/link'
import { motion,
         MotionConfig,
         useReducedMotion }         from 'motion/react'
import { ArrowRight,
         ChatRound,
         DocumentText }             from '@solar-icons/react'
import { MarketingFooterMini }      from '@/components/marketing/footer_mini'
import type {
  marketing_resource_action,
  marketing_resource_detail,
  marketing_resource_icon,
  marketing_resource_item,
  marketing_resource_page,
}                                   from '@/lib/marketing_resource_content'

const __ease: [number, number, number, number] = [0.16, 1, 0.3, 1]

const __action_class = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-white/[0.12] px-5 py-2.5 text-[13px] font-medium text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white'
const __MotionLink   = motion.create(Link)

/**BEGIN render resource icon */
function resource_icon({ icon }: { icon: marketing_resource_icon }) {

  if (icon === 'discord') {
    return <ChatRound size={18} weight="Bold" aria-hidden />
  }

  return <DocumentText size={18} weight="Bold" aria-hidden />

}

/**BEGIN render resource action */
function resource_action({
  action,
  reduce_motion,
}: {
  action        : marketing_resource_action
  reduce_motion : boolean | null
}) {

  const hover = reduce_motion ? undefined : { y: -2 }
  const tap   = reduce_motion ? undefined : { scale: 0.98 }

  const content = (
    <>
      {resource_icon({ icon: action.icon })}
      <span>{action.label}</span>
      <ArrowRight size={16} weight="Bold" aria-hidden />
    </>
  )

  if (action.external) {
    return (
      <motion.a
        href       ={action.href}
        target     ="_blank"
        rel        ="noopener noreferrer"
        whileHover ={hover}
        whileTap   ={tap}
        className  ={__action_class}
      >
        {content}
      </motion.a>
    )
  }

  return (
    <__MotionLink
      href       ={action.href}
      whileHover ={hover}
      whileTap   ={tap}
      className  ={__action_class}
    >
      {content}
    </__MotionLink>
  )

}

/**BEGIN render resource support item */
function resource_item({
  item,
  index,
  reduce_motion,
}: {
  item          : marketing_resource_item
  index         : number
  reduce_motion : boolean | null
}) {

  return (
    <motion.article
      key        ={item.title}
      initial    ={reduce_motion ? false : { opacity: 0, y: 16 }}
      animate    ={{ opacity: 1, y: 0 }}
      transition ={{ duration: 0.5, delay: 0.26 + index * 0.08, ease: __ease }}
      className  ="rounded-2xl border border-white/[0.09] bg-white/[0.025] p-5 sm:p-6"
    >
      <h2 className="text-[16px] font-medium tracking-tight text-white">{item.title}</h2>
      <p className="mt-2 max-w-md text-[14px] leading-relaxed text-white/55">{item.description}</p>
      <div className="mt-5">{resource_action({ action: item.action, reduce_motion })}</div>
    </motion.article>
  )

}

/**BEGIN render resource detail */
function resource_detail({ detail }: { detail: marketing_resource_detail }) {

  const content = detail.href ? (
    <a href={detail.href} className="break-words text-white underline decoration-white/25 underline-offset-4 transition-colors hover:text-emerald-300 hover:decoration-emerald-300/50">
      {detail.value}
    </a>
  ) : detail.value

  return (
    <div key={detail.label} className="rounded-2xl border border-white/[0.09] bg-white/[0.025] p-5 sm:p-6">
      <dt className="text-[11px] font-medium uppercase tracking-[0.18em] text-white/40">{detail.label}</dt>
      <dd className="mt-3 text-[14px] leading-relaxed text-white/75">{content}</dd>
    </div>
  )

}

/**
 * @description shared public-resource marketing page with honest empty states and support actions.
 * @param {{ page: marketing_resource_page }} props - route-specific public resource copy and links.
 * @returns {JSX.Element} the resource page and compact marketing footer.
 */
export function MarketingResourcePage({ page }: { page: marketing_resource_page }) {

  const reduce_motion = useReducedMotion()

  return (
    <MotionConfig reducedMotion="user">
      <main className="overflow-hidden bg-black pb-20 pt-24 sm:pb-28 sm:pt-28">
        <div className="relative mx-auto max-w-6xl px-6 sm:px-10">
          <section className="relative isolate overflow-hidden border border-white/[0.1] bg-[#050505]">
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.055)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.055)_1px,transparent_1px)] bg-[size:72px_72px]"
            />
            <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_70%_85%_at_50%_36%,rgba(255,255,255,0.05),transparent_70%)]" />
            <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 hidden w-px bg-white/[0.13] sm:block" />
            <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 hidden w-px bg-white/[0.13] sm:block" />

            <motion.div
              initial    ={reduce_motion ? false : { opacity: 0, y: 24 }}
              animate    ={{ opacity: 1, y: 0 }}
              transition ={{ duration: 0.64, ease: __ease }}
              className  ="relative mx-auto flex min-h-[440px] max-w-2xl flex-col items-center justify-center px-6 py-20 text-center sm:min-h-[480px] sm:px-10 sm:py-24"
            >
              <p className="text-[12px] font-medium uppercase tracking-[0.22em] text-white/45">{page.label}</p>
              <h1 className="mt-5 text-4xl font-normal leading-[1.04] tracking-[-0.045em] text-white sm:text-5xl md:text-6xl">
                {page.title}
              </h1>
              <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-white/60 sm:text-[16px]">
                {page.description}
              </p>
              <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
                {page.actions.map(action => (
                  <span key={action.href}>{resource_action({ action, reduce_motion })}</span>
                ))}
              </div>
            </motion.div>
          </section>

          {page.details && page.details.length > 0 && (
            <section aria-label="Business contact details" className="relative border-x border-white/[0.1] px-5 py-5 sm:px-8 sm:py-8">
              <dl className="grid gap-4 sm:grid-cols-2">
                {page.details.map(detail => resource_detail({ detail }))}
              </dl>
            </section>
          )}

          {page.items && page.items.length > 0 && (
            <section className="relative border-x border-b border-white/[0.1] px-5 py-5 sm:px-8 sm:py-8">
              <div className="grid gap-4 sm:grid-cols-2">
                {page.items.map((item, index) => resource_item({ item, index, reduce_motion }))}
              </div>
            </section>
          )}
        </div>
      </main>
      <MarketingFooterMini />
    </MotionConfig>
  )

}
