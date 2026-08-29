'use client'

import Image                                  from 'next/image'
import Link                                   from 'next/link'
import { useState, type FormEvent }           from 'react'
import { motion }                             from 'motion/react'
import { AegisLogo }                          from '@/components/icons/aegis_logo'
import { FooterSocials }                      from '@/components/marketing/footer_socials'
import { MARKETING_FOOTER }                   from '@/lib/marketing_content'

// - the landing footer follows the reference composition: image CTA first, editorial grid second. - \\

const __viewport  = { once: true, amount: 0.25 } as const
const __ease      : [number, number, number, number] = [0.22, 1, 0.36, 1]
const __cta_image = '/assets/marketing/footer-pixel-ocean.png'

/**
 * @description landing-page closing CTA and footer grid in the dark pixel-ocean style.
 * @returns {JSX.Element}
 */
export function MarketingFooter() {

  const { brand, brand_description, business, cta, copyright, newsletter, socials, columns, legal_links } = MARKETING_FOOTER
  const [__newsletter_submitted, __set_newsletter_submitted] = useState(false)

  const __handle_newsletter_submit = (event: FormEvent<HTMLFormElement>) => {

    event.preventDefault()

    const __email = new FormData(event.currentTarget).get('email')

    if (typeof __email !== 'string' || !__email.trim()) return

    __set_newsletter_submitted(true)

  }

  return (
    <footer className="font-rounded relative overflow-hidden bg-black px-3 pb-6 pt-4 text-white sm:px-6 sm:pb-8 sm:pt-6 lg:px-10">

      <motion.div
        initial     ={{ opacity: 0, y: 24, filter: 'blur(6px)' }}
        whileInView ={{ opacity: 1, y: 0,  filter: 'blur(0px)' }}
        viewport    ={__viewport}
        transition  ={{ duration: 0.9, ease: __ease }}
        className   ="relative isolate mx-auto min-h-[292px] max-w-[1920px] overflow-hidden rounded-[10px] shadow-[0_28px_100px_rgba(0,0,0,0.35)] sm:min-h-[320px] sm:rounded-[12px] lg:min-h-[360px]"
      >

        <Image
          src        ={__cta_image}
          alt        =""
          aria-hidden="true"
          fill
          sizes      ="(max-width: 640px) calc(100vw - 24px), (max-width: 1024px) calc(100vw - 48px), calc(100vw - 80px)"
          className  ="object-cover object-[center_68%]"
        />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-black/12" />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ background: 'linear-gradient(90deg, rgba(3, 8, 7, 0.24) 0%, rgba(3, 8, 7, 0.02) 50%, rgba(0, 0, 0, 0.38) 100%)' }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ background: 'linear-gradient(180deg, rgba(0, 0, 0, 0.08) 0%, transparent 42%, rgba(0, 0, 0, 0.24) 100%)' }}
        />

        <div className="relative flex min-h-[292px] flex-col items-center justify-center px-5 py-10 text-center sm:min-h-[320px] sm:px-12 sm:py-12 lg:min-h-[360px] lg:py-14">

          <h2 className="max-w-4xl text-pretty text-3xl font-normal leading-[0.98] tracking-[-1.4px] text-white drop-shadow-[0_2px_18px_rgba(0,0,0,0.24)] sm:text-4xl lg:text-5xl xl:text-6xl">
            <span className="block">{cta.line1}</span>
            <span className="block">{cta.line2}</span>
          </h2>

          <p className="mt-4 max-w-xl text-pretty text-sm leading-relaxed text-white/72 drop-shadow-[0_1px_12px_rgba(0,0,0,0.25)] sm:text-[15px]">
            {cta.subhead}
          </p>

          <motion.div
            className  ="mt-6 inline-block rounded-full"
            whileHover={{ scale: 1.03 }}
            whileTap   ={{ scale: 0.97 }}
            transition ={{ type: 'spring', stiffness: 400, damping: 22 }}
          >
            <Link
              href      ={cta.button.href}
              className ="inline-flex h-11 items-center gap-2 rounded-full bg-white px-5 font-medium text-[13px] text-black shadow-[0_10px_34px_rgba(0,0,0,0.3)] transition-colors hover:bg-white/[0.9]"
            >
              {cta.button.label}
              <span aria-hidden="true" className="text-[18px] leading-none">→</span>
            </Link>
          </motion.div>

        </div>

      </motion.div>

      <div className="mx-auto max-w-[1800px] px-1 py-12 sm:px-4 sm:py-14 lg:px-8 lg:py-16">

        <div className="grid gap-14 md:grid-cols-2 lg:grid-cols-[minmax(230px,1.2fr)_minmax(150px,0.75fr)_minmax(170px,0.85fr)_minmax(300px,1.45fr)] lg:gap-10 xl:gap-16">

          <div className="max-w-sm">

            <Link href="/" className="inline-flex items-center gap-3 text-white" aria-label={`${brand} home`}>
              <AegisLogo className="size-5" />
            <span className="text-[19px] tracking-[-0.45px]">{brand}</span>
            </Link>

            <p className="mt-4 max-w-[290px] text-[14px] leading-6 text-white/52">
              {brand_description}
            </p>

            <div className="mt-6 space-y-1 text-[12px] leading-5 text-white/45">
              <p className="text-white/65">{business.legal_name}</p>
              <address className="not-italic">{business.address}</address>
              <a href={`mailto:${business.email}`} className="block transition-colors hover:text-white">{business.email}</a>
              <a href={business.phone_href} className="block transition-colors hover:text-white">{business.phone}</a>
              <Link href="/checkout" className="mt-2 inline-block text-emerald-300 transition-colors hover:text-emerald-200">View plans and checkout →</Link>
            </div>

            <FooterSocials socials={socials} className="mt-6" />

          </div>

          <div className="grid grid-cols-2 gap-8 lg:contents">
            {columns.map(column => (
              <div key={column.heading}>

                <h3 className="font-medium text-[14px] tracking-[-0.15px] text-white/90">
                  {column.heading}
                </h3>

                <ul className="mt-4 flex flex-col gap-3">
                  {column.links.map(link => (
                    <li key={link.label}>
                      <Link
                        href      ={link.href}
                        className ="text-[14px] text-white/48 transition-colors hover:text-white"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>

              </div>
            ))}
          </div>

          <div className="md:col-span-2 lg:col-span-1">

            <h3 className="font-medium text-[14px] tracking-[-0.15px] text-white/90">
              {newsletter.heading}
            </h3>

            <p className="mt-4 max-w-md text-[14px] leading-6 text-white/52">
              {newsletter.description}
            </p>

            <form onSubmit={__handle_newsletter_submit} className="mt-5 flex max-w-md items-center rounded-full border border-white/[0.14] bg-white/[0.035] p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
              <label htmlFor="marketing-newsletter-email" className="sr-only">{newsletter.placeholder}</label>
              <input
                id           ="marketing-newsletter-email"
                name         ="email"
                type         ="email"
                required
                placeholder  ={newsletter.placeholder}
                autoComplete ="email"
                className    ="min-w-0 flex-1 bg-transparent px-4 py-3 text-[14px] text-white outline-none placeholder:text-white/35"
              />
              <button
                type      ="submit"
                className ="shrink-0 rounded-full bg-white px-5 py-3 text-[13px] font-medium text-black transition-colors hover:bg-white/[0.88] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                {__newsletter_submitted ? newsletter.success_label : newsletter.button_label}
              </button>
            </form>

            <p role="status" className="mt-3 min-h-5 text-[12px] text-white/35">
              {__newsletter_submitted ? 'Thanks — we will keep you posted.' : 'No spam. Only useful updates.'}
            </p>

          </div>

        </div>

        <div className="mt-12 flex flex-col gap-4 border-t border-white/[0.1] pt-5 text-[12px] text-white/38 sm:mt-14 sm:flex-row sm:items-center sm:justify-between">

          <span>{copyright}</span>

          <div className="flex flex-wrap gap-x-7 gap-y-2">
            {legal_links.map(link => (
              <Link
                key       ={link.label}
                href      ={link.href}
                className ="transition-colors hover:text-white"
              >
                {link.label}
              </Link>
            ))}
          </div>

        </div>

      </div>

    </footer>
  )

}
