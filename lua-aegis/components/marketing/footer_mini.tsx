import Link                  from 'next/link'
import { AegisLogo }         from '@/components/icons/aegis_logo'
import { FooterSocials }     from '@/components/marketing/footer_socials'
import { MARKETING_FOOTER }  from '@/lib/marketing_content'

// - simple, clean footer for the non-landing marketing pages (terms, privacy, cookies, pricing).        - \\
// -  no CTA card, no gradient mesh, no BorderBeam — just brand + columns + copyright on a plain border.   - \\
// -  the landing page keeps the heavy MarketingFooter; everything else uses this.                         - \\

/**
 * @description minimal marketing footer — brand, link columns, copyright + legal
 * @returns {JSX.Element}
 */
export function MarketingFooterMini() {

  const { brand, copyright, socials, columns, legal_links } = MARKETING_FOOTER

  return (
    <footer className="relative border-t border-white/[0.08] bg-black">

      <div className="mx-auto max-w-6xl px-6 py-12 sm:py-14">

        {/* !!! BRAND + LINK COLUMNS !!! */}

        <div className="flex flex-col gap-10 sm:flex-row sm:items-start sm:justify-between">

          <div className="flex items-center gap-2.5">
            <AegisLogo className="size-5 text-white" />
            <span
              className ="font-medium text-[15px] text-white"
              style     ={{ letterSpacing: '-0.3px' }}
            >
              {brand}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:gap-12">
            {columns.map(col => (
              <div key={col.heading}>
                <div
                  className ="font-semibold text-[13px] text-white"
                  style     ={{ letterSpacing: '-0.2px' }}
                >
                  {col.heading}
                </div>
                <ul className="mt-4 flex flex-col gap-3">
                  {col.links.map(link => (
                    <li key={link.label}>
                      <Link
                        href      ={link.href}
                        className ="text-[13px] text-white/55 transition-colors hover:text-white"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

        </div>

        {/* !!! COPYRIGHT + LEGAL + SOCIALS !!! */}

        <div className="mt-12 flex flex-col gap-4 border-t border-white/[0.06] pt-6 sm:flex-row sm:items-center sm:justify-between">

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[12.5px]">
            <span className="text-white/45">{copyright}</span>
            {legal_links.map(link => (
              <Link
                key       ={link.label}
                href      ={link.href}
                className ="text-white/55 transition-colors hover:text-white"
              >
                {link.label}
              </Link>
            ))}
          </div>

          <FooterSocials socials={socials} />

        </div>

      </div>

    </footer>
  )

}
