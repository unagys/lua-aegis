import type { Metadata }            from 'next'
import localFont                    from 'next/font/local'
import { SmoothScrollProvider }     from '@/components/marketing/smooth_scroll_provider'
import { MarketingNavbar }          from '@/components/marketing/navbar'
import { public_asset_url }         from '@/lib/public_asset_url'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const instant = false;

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
const __title    = 'Lua Aegis - Your #1 Script Whitelister'
const __desc     = "Your #1 Roblox Script Whitelister. Keep your script protected from crackers, leaks, and unauthorized users."

export const metadata: Metadata = {
  metadataBase: new URL('https://luaegis.net'),
  title       : {
    default : __title,
    template : '%s — Lua Aegis',
  },
  description : __desc,
  applicationName: 'Lua Aegis',
  authors     : [{ name: 'by.Synced Code Corp', url: 'https://luaegis.net' }],
  creator     : 'by.Synced Code Corp',
  publisher   : 'by.Synced Code Corp',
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


// - marketing surface font — Cursor Gothic (goth), same brand face as the rest of the app. four   - \\
// - cuts so font-bold / italic render real glyphs. descendants also inherit the global --font-sans - \\
// - (also goth) via globals.css; this className covers the wrapper itself.                          - \\
const __goth = localFont({
  src: [
    { path: '../../public/fonts/goth/goth.woff2',            weight: '100 500', style: 'normal' },
    { path: '../../public/fonts/goth/goth-Italic.woff2',     weight: '100 500', style: 'italic' },
    { path: '../../public/fonts/goth/goth-Bold.woff2',       weight: '600 900', style: 'normal' },
    { path: '../../public/fonts/goth/goth-BoldItalic.woff2', weight: '600 900', style: 'italic' },
  ],
  display: 'swap',
})

export default function MarketingLayout({ children }: { children: React.ReactNode }) {

  return (
    <div className={`${__goth.className} min-h-dvh bg-black text-white`}>
      <MarketingNavbar />
      <SmoothScrollProvider>
        {children}
      </SmoothScrollProvider>
    </div>
  )

}
