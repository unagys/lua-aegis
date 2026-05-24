'use client'

// - docs top bar — Vercel-style chrome built on HeroUI primitives. theme tokens drive color, the - \\
// - .light / .dark class on .docs-root flips them.                                                - \\
import Link               from 'next/link'
import { Magnifer,
         HamburgerMenu }  from '@solar-icons/react'
import { Button }         from '@hui-component/button'
import { Input }          from '@hui-component/input'
import { AegisLogo }      from '@/components/icons/aegis_logo'
import { DocsThemeToggle } from './docs_theme'

export function DocsNavbar({ onOpenMobileNav }: { onOpenMobileNav: () => void }) {
  return (
    <header className="sticky top-0 z-30 border-b border-separator bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-[60px] max-w-[1400px] items-center gap-5 px-4 sm:px-6 lg:px-8">

        <Button
          variant   ="ghost"
          size      ="sm"
          isIconOnly
          onPress   ={onOpenMobileNav}
          aria-label="Open navigation"
          className ="md:hidden"
        >
          <HamburgerMenu size={18} color="currentColor" />
        </Button>

        <Link href="/docs" className="flex items-center gap-2.5 text-foreground">
          <AegisLogo className="h-[18px] w-[18px]" />
          <span className="text-[14px] font-semibold tracking-[-0.01em]">
            Lua Aegis
          </span>
          <span className="border-l border-separator pl-2.5 text-[14px] text-muted">
            Docs
          </span>
        </Link>

        <div className="relative ml-auto hidden md:block">
          <Magnifer size={13} color="currentColor" className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-muted" />
          <Input
            type        ="search"
            placeholder ="Search docs"
            aria-label  ="Search documentation"
            className   ="h-9 w-64 pl-9 text-[13px] bg-default"
          />
        </div>

        <nav className="ml-auto flex items-center gap-2 md:ml-0">
          <Link
            href     ="/"
            className="hidden sm:block px-2 text-[13.5px] text-muted hover:text-foreground transition-colors"
          >
            Home
          </Link>
          <DocsThemeToggle />
          <Link href="/dashboard" className="!no-underline">
            <Button variant="primary" size="sm">
              Dashboard
            </Button>
          </Link>
        </nav>
      </div>
    </header>
  )
}
