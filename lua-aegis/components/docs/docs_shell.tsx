'use client'

// - light-themed shell for /docs/*. holds navbar + sidebar + mobile drawer state. pages render inside - \\
// - the children slot; the right-rail TOC scans <article id="docs-article"> for h2/h3 headings.        - \\
import { useState }            from 'react'
import { DocsNavbar }          from './docs_navbar'
import { DocsSidebar }         from './docs_sidebar'
import { DocsMobileNav }       from './docs_mobile_nav'
import { DocsTocRail }         from './docs_toc'
import { DocsSectionBar }      from './docs_section_bar'
import { DocsThemeProvider }   from './docs_theme'

export function DocsShell({ children }: { children: React.ReactNode }) {

  const [mobile_open, set_mobile_open] = useState(false)

  return (
    <DocsThemeProvider>
      <div className="docs-root light min-h-screen bg-background text-foreground antialiased">
        <DocsNavbar     onOpenMobileNav={() => set_mobile_open(true)} />
        <DocsSectionBar is_nav_open={mobile_open} on_toggle_nav={() => set_mobile_open((v) => !v)} />
        <DocsMobileNav  open={mobile_open} on_close={() => set_mobile_open(false)} />

        <div className="mx-auto flex max-w-[1216px] gap-8 px-4 sm:px-6 lg:px-8">
          <DocsSidebar />
          <main className="min-w-0 flex-1 max-w-[640px] py-10">
            {children}
          </main>
          <DocsTocRail />
        </div>
      </div>
    </DocsThemeProvider>
  )
}
