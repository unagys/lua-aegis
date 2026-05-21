import type { Metadata }            from 'next'
import localFont                    from 'next/font/local'
import { SmoothScrollProvider }     from '@/components/marketing/smooth_scroll_provider'
import { MarketingNavbar }          from '@/components/marketing/navbar'

// - marketing route group layout — passthrough only. root layout (app/layout.tsx) already wraps  - \\
// - children with TopbarProvider + ToastProvider + SystemGuard, so we don't re-mount any of those. - \\
// - this layout's only jobs:                                                                        - \\
// -   1. scope a marketing-specific font and a black background.                                    - \\
// -   2. mount Lenis-based smooth scroll so the analytics → pricing parallax reads as fluid.          - \\

const __og_image = '/assets/synccodeuploadedcontent/comingsoonby7yuw.png'
const __icon     = '/assets/synccodeuploadedcontent/imgb.png'
const __desc     = "Keep your Roblox scripts from getting leaked. Device-locked keys, a whitelist, and a loader that's a pain to rip apart."

export const metadata: Metadata = {
  metadataBase: new URL('https://luaegis.net'),
  title       : 'Lua Aegis — anti-leak script delivery for Roblox',
  description : __desc,
  icons       : { icon: __icon, shortcut: __icon, apple: __icon },
  openGraph   : {
    type    : 'website',
    siteName: 'Lua Aegis by Synced',
    url     : 'https://luaegis.net',
    title   : 'Lua Aegis — anti-leak script delivery for Roblox',
    description: __desc,
    images  : [{ url: __og_image, width: 870, height: 549, alt: 'Lua Aegis' }],
  },
  twitter     : {
    card       : 'summary_large_image',
    title      : 'Lua Aegis — anti-leak script delivery for Roblox',
    description: __desc,
    images     : [__og_image],
  },
}


// - load a single font file (Unica77LLWeb-Regular.woff) and bind it to every weight class so any   - \\
// - font-medium / font-normal / font-light Tailwind class on this surface still resolves to this    - \\
// - one face. weight: '100 900' tells next/font/local to use this single file regardless of the     - \\
// - requested weight; the rendered glyphs are always the Regular cut. dashboard routes are          - \\
// - unaffected — they keep using the global font from app/layout.tsx.                                - \\
const __unica77_regular = localFont({
  src    : '../../public/fonts/Unica77LLWeb-Regular.woff',
  weight : '100 900',
  display: 'swap',
})

export default function MarketingLayout({ children }: { children: React.ReactNode }) {

  return (
    <div className={`${__unica77_regular.className} min-h-dvh bg-black text-white`}>
      <MarketingNavbar />
      <SmoothScrollProvider>
        {children}
      </SmoothScrollProvider>
    </div>
  )

}
