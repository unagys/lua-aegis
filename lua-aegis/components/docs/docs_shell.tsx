'use client'

// - light-themed shell for /docs/*. holds navbar + sidebar + mobile drawer state. pages render inside - \\
// - the children slot, with DocsTocProvider wrapping so DocsSection ids feed the right rail.           - \\
import { useState }            from 'react'
import { DocsNavbar }          from './docs_navbar'
import { DocsSidebar }         from './docs_sidebar'
import { DocsMobileNav }       from './docs_mobile_nav'
import { DocsTocRail }         from './docs_toc'
import { DocsThemeProvider }   from './docs_theme'

export function DocsShell({ children }: { children: React.ReactNode }) {

  const [mobile_open, set_mobile_open] = useState(false)

  return (
    <DocsThemeProvider>
      <div className="docs-root light min-h-screen bg-background text-foreground antialiased">
        <DocsNavbar onOpenMobileNav={() => set_mobile_open(true)} />
        <DocsMobileNav open={mobile_open} on_close={() => set_mobile_open(false)} />

        <div className="mx-auto flex max-w-[1400px] gap-8 px-4 sm:px-6 lg:px-8">
          <DocsSidebar />
          <main className="min-w-0 flex-1 py-10">
            {children}
          </main>
          <DocsTocRail />
        </div>
      </div>
    </DocsThemeProvider>
  )
}
