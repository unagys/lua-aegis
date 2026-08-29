import type { Metadata }            from 'next'
import { SmoothScrollProvider }     from '@/components/marketing/smooth_scroll_provider'
import { MarketingNavbar }          from '@/components/marketing/navbar'
import { public_asset_url }         from '@/lib/public_asset_url'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

// - marketing route group layout — passthrough only. root layout (app/layout.tsx) already wraps  - \\
// - children with TopbarProvider + ToastProvider + SystemGuard, so we don't re-mount any of those. - \\
// - this layout's only jobs:                                                                        - \\
// -   1. scope a marketing-specific font and a black background.                                    - \\
// -   2. mount Lenis-based smooth scroll so the analytics → pricing parallax reads as fluid.          - \\

// - marketing-surface metadata. lives on the layout so EVERY marketing route (/, /terms, /privacy-     - \\
// -  policy, /cookies) inherits a consistent OG/Twitter card + favicon set. legal pages override          - \\
// -  `title` + `description` at the page level; everything else falls through unchanged.                  - \\
// -                                                                                                        - \\
// - canonical: each marketing route lists its own canonical via alternates; here we cover the base.        - \\
// - robots: marketing surface is fully indexable. dashboard / api / loader / ads / etc. live on other      - \\
// -  subdomains and don't see this metadata.                                                                 - \\
// - icons: imgb.png is the brand mark used for favicon + apple touch + shortcut.                             - \\
// - OG image dimensions follow the source PNG (870×406). social platforms scale to fit; the explicit width   - \\
// -  / height saves them an image fetch when generating the card.                                              - \\

const __og_image = public_asset_url('/assets/content/imgbysyntiah.png')
const __icon     = public_asset_url('/assets/synccodeuploadedcontent/imgb.png')
const __title    = 'Lua Aegis — Script protection and access management'
const __desc     = 'Lua Aegis is an independent SaaS for developers who protect, license, and manage their own or authorized Lua code.'

export const metadata: Metadata = {
  metadataBase: new URL('https://luaegis.net'),
  title       : {
    default : __title,
    template : '%s — Lua Aegis',
  },
  description : __desc,
  applicationName: 'Lua Aegis',
  authors     : [{ name: 'ATOMIK LANCAR JAYA', url: 'https://luaegis.net' }],
  creator     : 'ATOMIK LANCAR JAYA',
  publisher   : 'ATOMIK LANCAR JAYA',
  generator   : 'Next.js',
  keywords    : [
    'Roblox script protection',
    'Roblox whitelist',
    'Lua obfuscation',
    'Roblox loader',
    'script anti-leak',
    'device-locked keys',
    'Lua Aegis',
  ],
  category    : 'technology',
  alternates  : {
    canonical: 'https://luaegis.net',
  },
  icons       : {
    icon    : [{ url: __icon, type: 'image/png' }],
    shortcut: [{ url: __icon }],
    apple   : [{ url: __icon }],
  },
  robots      : {
    index   : true,
    follow  : true,
    nocache : false,
    googleBot: {
      index            : true,
      follow           : true,
      'max-image-preview': 'large',
      'max-snippet'      : -1,
      'max-video-preview': -1,
    },
  },
  openGraph   : {
    type      : 'website',
    locale    : 'en_US',
    siteName  : 'Lua Aegis',
    url       : 'https://luaegis.net',
    title     : __title,
    description: __desc,
    images    : [{
      url    : __og_image,
      width  : 870,
      height : 406,
      type   : 'image/png',
      alt    : 'Lua Aegis — anti-leak script delivery for Roblox',
    }],
  },
  twitter     : {
    card       : 'summary_large_image',
    site       : '@luaegis',
    creator    : '@luaegis',
    title      : __title,
    description: __desc,
    images     : [{ url: __og_image, alt: 'Lua Aegis — anti-leak script delivery for Roblox' }],
  },
  formatDetection: {
    email    : false,
    telephone: false,
    address  : false,
  },
}


// - marketing surface font: SF Pro, same brand face as the rest of the app. inherited - \\
// - from the root layout's --font-sans (app/styles/fonts.style.css) via `font-sans` on <body> — no  - \\
// - separate font wiring needed here.                                                                - \\
export default function MarketingLayout({ children }: { children: React.ReactNode }) {

  return (
    <div className="min-h-dvh bg-black text-white">
      <MarketingNavbar />
      <SmoothScrollProvider>
        {children}
      </SmoothScrollProvider>
    </div>
  )

}
