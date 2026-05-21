import Link                                       from 'next/link'
import { AegisLogo }                              from '@/components/icons/aegis_logo'
import { MARKETING_FOOTER }                       from '@/lib/marketing_content'
import type { MarketingFooterSocialIcon }        from '@/lib/marketing_content'

// - landing-page footer. two stacked rounded cards:                                                  - \\
// -   1. main card  — brand block (mark + name + tagline + social chips) on the left, 3 link columns  - \\
// -                    on the right.                                                                    - \\
// -   2. legal strip — slim row below the main card; copyright left, legal links right.                 - \\
// -  socials render as individual chip buttons (subtle border, rounded) so each one is its own click    - \\
// -  target instead of a flat row of plain icons.                                                       - \\
// -                                                                                                      - \\
// - icon exception: solar-icons does not ship platform brand marks, so X / Discord / GitHub render       - \\
// -  as inline SVGs sourced from each platform's official brand kit. this is the same exception          - \\
// -  pattern used in cta_final_section.tsx for the closing-CTA arrow — brand glyphs aren't covered       - \\
// -  by the @solar-icons rule.                                                                            - \\

// - X (twitter) brand mark. - \\
function __XIcon() {

  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className="size-4">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  )

}

// - discord brand mark. - \\
function __DiscordIcon() {

  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className="size-[18px]">
      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  )

}

// - github brand mark. - \\
function __GitHubIcon() {

  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className="size-[18px]">
      <path d="M12 .5C5.37.5 0 5.78 0 12.292c0 5.211 3.438 9.63 8.205 11.188.6.111.82-.254.82-.567 0-.28-.01-1.022-.015-2.005-3.338.711-4.042-1.582-4.042-1.582-.546-1.361-1.335-1.725-1.335-1.725-1.087-.731.084-.716.084-.716 1.205.082 1.838 1.215 1.838 1.215 1.07 1.803 2.809 1.282 3.495.981.108-.763.417-1.282.76-1.577-2.665-.295-5.466-1.309-5.466-5.827 0-1.287.465-2.339 1.235-3.164-.135-.298-.54-1.497.105-3.121 0 0 1.005-.316 3.3 1.209.96-.262 1.98-.392 3-.398 1.02.006 2.04.136 3 .398 2.28-1.525 3.285-1.209 3.285-1.209.645 1.624.24 2.823.12 3.121.765.825 1.23 1.877 1.23 3.164 0 4.53-2.805 5.527-5.475 5.817.435.36.81 1.096.81 2.221 0 1.606-.015 2.898-.015 3.286 0 .315.21.69.825.57C20.565 21.917 24 17.495 24 12.292 24 5.78 18.627.5 12 .5z" />
    </svg>
  )

}

const __social_icon_map: Record<MarketingFooterSocialIcon, () => React.JSX.Element> = {
  x       : __XIcon,
  discord : __DiscordIcon,
  github  : __GitHubIcon,
}

/**
 * @description landing-page footer
 * @returns {JSX.Element}
 */
export function MarketingFooter() {

  const { brand, tagline, copyright, socials, columns, legal_links } = MARKETING_FOOTER

  return (
    <footer className="relative bg-black pb-8 sm:pb-12">

      <div className="mx-auto flex max-w-6xl flex-col gap-3 px-3 pt-3 sm:px-6 sm:pt-6">

        {/* !!! MAIN CARD — BRAND + LINK COLUMNS !!! */}

        <div className="rounded-3xl border border-white/[0.08] bg-[#0a0a0c]">

          <div className="flex flex-col gap-12 px-6 py-10 sm:px-10 sm:py-12 lg:flex-row lg:justify-between lg:gap-20">

            {/* - brand block — logo + name inline, tagline, then social chip-buttons. - */}
            <div className="max-w-sm">

              <div className="flex items-center gap-2.5">
                {/* - logo wrapper: rounded-square so the mark feels equivalent to the icon-in-tile - */}
                {/* -  pattern from the reference design without inverting the brand glyph colors.   - */}
                <span className="inline-flex size-9 items-center justify-center rounded-xl bg-white/[0.04] border border-white/[0.08]">
                  <AegisLogo className="size-5 text-white" />
                </span>
                <span
                  className ="font-medium text-[15px] text-white"
                  style     ={{ letterSpacing: '-0.3px' }}
                >
                  {brand}
                </span>
              </div>

              <p className="mt-5 text-pretty text-[13px] text-white/55 leading-[1.55]">
                {tagline}
              </p>

              <div className="mt-6 flex items-center gap-2">
                {socials.map(social => {

                  const Icon = __social_icon_map[social.icon]

                  return (
                    <Link
                      key        ={social.label}
                      href       ={social.href}
                      aria-label ={social.label}
                      className  ="inline-flex size-9 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.02] text-white/65 transition-colors hover:bg-white/[0.05] hover:text-white"
                    >
                      <Icon />
                    </Link>
                  )

                })}
              </div>

            </div>

            {/* - 3 link columns. 2-up on mobile, 3-up on sm+. - */}
            <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 sm:gap-12 lg:gap-16">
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

        </div>

        {/* !!! BOTTOM CARD — COPYRIGHT + LEGAL LINKS !!! */}

        <div className="rounded-3xl border border-white/[0.08] bg-[#0a0a0c]">

          <div className="flex flex-col gap-4 px-6 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-10">
            <div className="text-[12.5px] text-white/45">
              {copyright}
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-[12.5px]">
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
          </div>

        </div>

      </div>

    </footer>
  )

}
