'use client'

// - /docs landing — asymmetric 2-up zig-zag (per docs DESIGN.md). featured card with emerald accent, - \\
// - then a wider grid of "other stops". HeroUI Card everywhere. theme tokens drive color so dark mode  - \\
// - mirrors automatically.                                                                              - \\
import Link              from 'next/link'
import { ArrowRight,
         Code,
         Key,
         Gamepad,
         Bolt,
         ShieldCheck,
         Cart3 }         from '@solar-icons/react'
import { Card }          from '@hui-component/card'
import { Chip }          from '@hui-component/chip'
import { DocsHero }      from '@/components/docs/docs_hero'
import { DocsPage }      from '@/components/docs/docs_page'

const __updated = 'March 21, 2026'
const __version = 'v0.1.0'

interface link_card {
  href : string
  label: string
  desc : string
  Icon : React.ComponentType<{ size?: number; color?: string; weight?: 'Bold' | 'Linear'; className?: string }>
  tag ?: string
}

const __featured: link_card = {
  href : '/docs/get-started',
  label: 'Get your API key',
  desc : 'Sign in, mint a Bearer token, make your first call against /api/v3/me. Five minutes, no detours.',
  Icon : Key,
  tag  : 'Start here',
}

const __side_cards: link_card[] = [
  {
    href : '/docs/api',
    label: 'API reference',
    desc : 'Every /api/v3 endpoint we ship — auth, projects, users, sessions, integrations.',
    Icon : Code,
  },
  {
    href : '/docs/sdk-key-check',
    label: 'Roblox SDK library',
    desc : 'The loadstring library players paste in. api.check_key, api.load_script, signed requests.',
    Icon : Gamepad,
  },
]

const __features: link_card[] = [
  {
    href : '/docs/ads',
    label: 'Ad reward flows',
    desc : 'Lootlabs, Linkvertise, Work.ink — checkpoints that mint a key when a player clears them.',
    Icon : Cart3,
  },
  {
    href : '/docs/macros/luraph',
    label: 'Luraph macros',
    desc : 'LPH_NO_VIRTUALIZE, LPH_JIT, LPH_ENCFUNC. When to use them, when not to.',
    Icon : Bolt,
  },
  {
    href : '/docs/macros/luaegis',
    label: 'Loader internals',
    desc : "What lives inside the loader template, why your script does not get LA_* macros.",
    Icon : ShieldCheck,
  },
]

export default function DocsLandingPage() {
  return (
    <DocsPage bare className="max-w-none">
      <DocsHero
        variant ="landing"
        eyebrow ={`${__version} · Updated ${__updated}`}
        title   ="Lua Aegis Documentation"
        subtitle="Bind your Roblox scripts to a key, hand them out through ad reward flows, and run them through a sealed loader. Every endpoint we ship and every Lua helper you can paste in."
      />

      {/* - ASYMMETRIC ZIG-ZAG: one featured card + two stacked compact ones - */}
      <div className="mt-2 grid grid-cols-1 lg:grid-cols-[1.35fr_1fr] gap-4">

        {/* featured — emerald-tinted - */}
        <Link href={__featured.href} className="docs-card-lift group block no-underline">
          <Card className="h-full overflow-hidden">
            <div className="relative h-full p-6 sm:p-7 bg-[color-mix(in_oklab,var(--accent)_4%,var(--surface))]">
              <span
                className="pointer-events-none absolute -top-16 -right-16 h-48 w-48 rounded-full opacity-50"
                style={{ background: 'radial-gradient(closest-side, color-mix(in oklab, var(--accent) 30%, transparent), transparent 70%)' }}
                aria-hidden="true"
              />
              <div className="relative flex h-full flex-col gap-3">
                <div className="flex items-center gap-2">
                  <__featured.Icon size={18} color="var(--accent)" weight="Bold" />
                  {__featured.tag && (
                    <Chip color="accent" variant="soft" size="sm" className="text-[10.5px]">
                      {__featured.tag}
                    </Chip>
                  )}
                </div>
                <p className="text-[20px] font-semibold text-foreground tracking-[-0.02em]">
                  {__featured.label}
                </p>
                <p className="max-w-md text-[14px] leading-relaxed text-foreground/70">
                  {__featured.desc}
                </p>
                <span className="mt-auto inline-flex items-center gap-1 pt-2 text-[13px] font-medium text-accent transition-transform group-hover:translate-x-0.5">
                  Read
                  <ArrowRight size={12} color="currentColor" weight="Bold" />
                </span>
              </div>
            </div>
          </Card>
        </Link>

        {/* two stacked compact - */}
        <div className="grid grid-cols-1 gap-4">
          {__side_cards.map(({ href, label, desc, Icon }) => (
            <Link key={href} href={href} className="docs-card-lift group block no-underline">
              <Card className="h-full">
                <div className="flex h-full items-start gap-3.5 p-5">
                  <Icon size={16} color="currentColor" weight="Bold" className="mt-0.5 shrink-0 text-foreground/70" />
                  <div className="flex flex-col">
                    <p className="text-[14.5px] font-semibold text-foreground tracking-[-0.01em]">
                      {label}
                    </p>
                    <p className="mt-1 text-[13px] leading-relaxed text-foreground/70">
                      {desc}
                    </p>
                    <span className="mt-3 inline-flex items-center gap-1 text-[12.5px] font-medium text-accent transition-transform group-hover:translate-x-0.5">
                      Read
                      <ArrowRight size={11} color="currentColor" weight="Bold" />
                    </span>
                  </div>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      </div>

      {/* - OTHER STOPS — text-list rather than another card grid, breaks the rhythm - */}
      <section className="mt-16">
        <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">
          Other stops
        </h2>
        <div className="mt-2 divide-y divide-separator">
          {__features.map(({ href, label, desc, Icon }) => (
            <Link
              key      ={href}
              href     ={href}
              className="group flex items-start gap-4 py-5 no-underline"
            >
              <Icon size={17} color="currentColor" weight="Linear" className="mt-1 shrink-0 text-muted transition-colors group-hover:text-accent" />
              <div className="flex-1 min-w-0">
                <p className="text-[14.5px] font-semibold text-foreground transition-colors group-hover:text-accent">
                  {label}
                </p>
                <p className="mt-1 text-[13.5px] leading-relaxed text-foreground/70">
                  {desc}
                </p>
              </div>
              <ArrowRight
                size      ={14}
                color     ="currentColor"
                weight    ="Bold"
                className ="mt-1.5 shrink-0 text-muted transition-all duration-200 group-hover:text-accent group-hover:translate-x-0.5"
              />
            </Link>
          ))}
        </div>
      </section>

      {/* - WHAT IT DOES — a quiet final paragraph block, no card chrome - */}
      <section className="mt-16 max-w-2xl">
        <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">
          What this product does
        </h2>
        <p className="mt-3 text-[15px] leading-[1.7] text-foreground/80">
          Lua Aegis is a key system and loader for Roblox script developers. You gate your scripts behind keys, hand the keys out (sales, free reward flows, Discord whitelist), and the loader at <code className="rounded bg-default px-[5px] py-[2px] text-[12.5px] font-mono text-foreground">loader.luaegis.net</code> validates each session before your code runs. The dashboard at <code className="rounded bg-default px-[5px] py-[2px] text-[12.5px] font-mono text-foreground">luaegis.net</code> manages projects, scripts, users, and rewards. The API at <code className="rounded bg-default px-[5px] py-[2px] text-[12.5px] font-mono text-foreground">api.luaegis.net</code> drives the same actions from your bots and tools.
        </p>
        <p className="mt-3 text-[15px] leading-[1.7] text-foreground/80">
          Start with <Link href="/docs/get-started" className="text-accent underline underline-offset-[3px] decoration-accent/35 hover:decoration-accent">Get Started</Link>. Once you have a key, the <Link href="/docs/api" className="text-accent underline underline-offset-[3px] decoration-accent/35 hover:decoration-accent">API reference</Link> covers every endpoint.
        </p>
      </section>
    </DocsPage>
  )
}
