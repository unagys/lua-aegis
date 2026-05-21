'use client'

import Link from 'next/link'
import {
  Routing, Cpu, ShieldCheck, CodeCircle, Server, Database, Document, Star,
  Bolt, AltArrowRight,
}                                                  from '@solar-icons/react'

// - /development index page. renders inside the docs shell defined in _shared/docs-shell.tsx so      - \\
// - the left sidebar persists. this page is the "landing" — hero + categorized card grid.            - \\

interface HubCard {
  href       : string
  title      : string
  subtitle   : string
  description: string
  icon       : typeof Routing
  accent_grad: string
  accent_ring: string
  accent_text: string
  status    ?: 'live' | 'wip' | 'concept'
}

interface CardGroup {
  title : string
  blurb : string
  cards : HubCard[]
}

const __GROUPS: CardGroup[] = [
  {
    title: 'Getting started',
    blurb: 'Pick a starting point depending on what you want to learn.',
    cards: [
      {
        href       : '/development/all',
        title      : 'All flows · one page',
        subtitle   : 'every diagram stacked',
        description: 'The complete mental model on a single mega-canvas. Every subsystem flow with section headers. Pan + zoom, no chrome.',
        icon       : Bolt,
        accent_grad: 'from-yellow-500/30 to-yellow-700/10',
        accent_ring: 'ring-yellow-400/30',
        accent_text: 'rgb(253 224 71)',
        status     : 'live',
      },
      {
        href       : '/development/system-overview',
        title      : 'System overview',
        subtitle   : 'architecture · packages · cache · external',
        description: 'How lua-aegis (Next.js server), lua-aegis-bot (admin), and lua-aegis-user-bot (customer) cooperate. Auth, cache, integrations — end-to-end.',
        icon       : Routing,
        accent_grad: 'from-violet-500/30 to-violet-700/10',
        accent_ring: 'ring-violet-400/30',
        accent_text: 'rgb(196 181 253)',
        status     : 'live',
      },
    ],
  },
  {
    title: 'Subsystem flows',
    blurb: 'End-to-end visual walkthroughs of each runtime path.',
    cards: [
      {
        href       : '/development/whitelist-flow',
        title      : 'Whitelist flow',
        subtitle   : 'v9 script execution',
        description: 'Loader UA gate → /pl preload → /auth/init → /auth/start (HWID bind) → heartbeat (30s) → /script_serve + WS upgrade. v8 deprecated shadow.',
        icon       : CodeCircle,
        accent_grad: 'from-emerald-500/30 to-emerald-700/10',
        accent_ring: 'ring-emerald-400/30',
        accent_text: 'rgb(110 231 183)',
        status     : 'live',
      },
      {
        href       : '/development/rewards-flow',
        title      : 'Rewards flow',
        subtitle   : 'visitor → ad checkpoints → key',
        description: '/r/<slug> → Turnstile gate → /bootstrap → /start → /step×N → /ads/callback (8 probes) → /finish. Differential retention + signal_log aggregate.',
        icon       : Routing,
        accent_grad: 'from-fuchsia-500/30 to-fuchsia-700/10',
        accent_ring: 'ring-fuchsia-400/30',
        accent_text: 'rgb(240 171 252)',
        status     : 'live',
      },
      {
        href       : '/development/bot-flow',
        title      : 'Discord bot flows',
        subtitle   : 'admin (3 cmds) + user bot (14 cmds + 5 btns)',
        description: 'Both bots route Discord interactionCreate → handler → typed api adapter → lua-aegis /api/v3 with Bearer. Middleware allowlist skips CSRF.',
        icon       : Cpu,
        accent_grad: 'from-sky-500/30 to-sky-700/10',
        accent_ring: 'ring-sky-400/30',
        accent_text: 'rgb(125 211 252)',
        status     : 'live',
      },
    ],
  },
  {
    title: 'Reference',
    blurb: 'Catalogs and topology for ops, security, and schema.',
    cards: [
      {
        href       : '/development/defense-catalog',
        title      : 'Anti-bypass catalog',
        subtitle   : '3 pre-gate · 8 server · 3 provider · 10 client (roadmap)',
        description: 'Every probe: id, hard/soft mode, score contribution, threat model. Verdict aggregator + reward_signal_log dedup wiring.',
        icon       : ShieldCheck,
        accent_grad: 'from-rose-500/30 to-rose-700/10',
        accent_ring: 'ring-rose-400/30',
        accent_text: 'rgb(252 165 165)',
        status     : 'live',
      },
      {
        href       : '/development/data-model',
        title      : 'Data model',
        subtitle   : 'tables · retention · FK graph',
        description: 'Config, exec, reward, audit, and meta domains. CASCADE chains shown; loose text references dashed. Retention badges per table.',
        icon       : Database,
        accent_grad: 'from-amber-500/30 to-amber-700/10',
        accent_ring: 'ring-amber-400/30',
        accent_text: 'rgb(252 211 77)',
        status     : 'live',
      },
      {
        href       : '/development/deployment',
        title      : 'Deployment topology',
        subtitle   : 'Hostinger + Supabase + CF + R2 + Redis',
        description: 'Production stack. KVM2 VPS w/ PM2, Supabase Pro (PITR), Cloudflare cache rules, self-hosted Redis. 16 pg_cron jobs enumerated.',
        icon       : Server,
        accent_grad: 'from-cyan-500/30 to-cyan-700/10',
        accent_ring: 'ring-cyan-400/30',
        accent_text: 'rgb(103 232 249)',
        status     : 'live',
      },
    ],
  },
  {
    title: 'Direction',
    blurb: 'Where the product is going and what justifies the work.',
    cards: [
      {
        href       : '/development/roadmap',
        title      : 'Goal & roadmap',
        subtitle   : 'shipped · in-progress · planned · aspirational',
        description: '13 shipped milestones (rounds 1-8 + 066/067), 3 in-progress, 4 planned, 5 aspirational. North star: Luarmor feature parity with tighter cost economics.',
        icon       : Star,
        accent_grad: 'from-yellow-500/30 to-yellow-700/10',
        accent_ring: 'ring-yellow-400/30',
        accent_text: 'rgb(253 224 71)',
        status     : 'live',
      },
    ],
  },
]

const __STATUS_BADGE: Record<NonNullable<HubCard['status']>, { label: string; cls: string }> = {
  live    : { label: 'live',    cls: 'bg-emerald-500/12 text-emerald-300 ring-emerald-400/25' },
  wip     : { label: 'wip',     cls: 'bg-amber-500/12 text-amber-300 ring-amber-400/25'        },
  concept : { label: 'concept', cls: 'bg-violet-500/12 text-violet-300 ring-violet-400/25'     },
}

export default function DevelopmentIndexPage() {

  return (
    <div className="px-6 md:px-10 lg:px-14 py-10 max-w-5xl mx-auto">

      {/* !!! HERO !!! */}
      <section className="mb-12">
        <div className="flex items-center gap-2 mb-4 text-[11px] font-mono text-white/45">
          <span>internal</span>
          <span className="text-white/20">/</span>
          <span>development</span>
          <span className="text-white/20">/</span>
          <span className="text-white/70">introduction</span>
        </div>

        <div className="flex items-start gap-4 mb-5">
          <div className="hidden sm:flex size-12 items-center justify-center rounded-2xl bg-linear-to-b from-violet-500/30 to-violet-700/10 shadow-[0_0.5px_0_#ffffff40,0_2px_4px_#00000090_inset] ring-1 ring-violet-400/30 shrink-0">
            <Document size={22} color="rgb(196 181 253)" weight="Bold" />
          </div>
          <div className="flex flex-col min-w-0">
            <h1 className="text-3xl md:text-4xl font-semibold tracking-tight text-white leading-tight">
              lua-aegis · developer area
            </h1>
            <p className="text-[13px] text-white/45 mt-2 font-mono">
              v0.9 · last shipped <span className="text-white/65">round 8 + 066/067</span> · production 404-gated
            </p>
          </div>
        </div>

        <p className="text-[15px] leading-relaxed text-white/75 max-w-3xl">
          <span className="text-white font-medium">lua-aegis</span> is a Roblox script protection + ad-reward monetization platform.
          Three packages cooperate:{' '}
          <span className="text-violet-300">lua-aegis</span> (Next.js server + dashboard + loader infra),{' '}
          <span className="text-emerald-300">lua-aegis-bot</span> (admin Discord bot),
          and <span className="text-cyan-300">lua-aegis-user-bot</span> (customer-facing whitelist panel).
          The pages here document every subsystem end-to-end as interactive React Flow diagrams.
        </p>

        <div className="flex flex-wrap items-center gap-2 mt-6">
          <Link
            href     ="/development/system-overview"
            className="inline-flex items-center gap-1.5 rounded-lg bg-violet-500/15 text-violet-200 ring-1 ring-violet-400/30 px-3 py-1.5 text-[12px] font-medium hover:bg-violet-500/22 transition-colors"
          >
            Start with system overview
            <AltArrowRight size={12} color="rgb(196 181 253)" weight="Bold" />
          </Link>
          <Link
            href     ="/development/all"
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.04] text-white/75 ring-1 ring-white/10 px-3 py-1.5 text-[12px] font-medium hover:bg-white/[0.08] hover:text-white transition-colors"
          >
            Or see all flows on one page
            <AltArrowRight size={12} color="rgba(255,255,255,0.65)" weight="Bold" />
          </Link>
        </div>
      </section>

      {/* !!! GROUPED CARD SECTIONS !!! */}
      {__GROUPS.map((group, gi) => (
        <section key={group.title} className={gi === 0 ? '' : 'mt-10'}>
          <div className="mb-3 flex items-baseline justify-between gap-4">
            <h2 className="text-[15px] font-semibold tracking-tight text-white">
              {group.title}
            </h2>
            <p className="text-[12px] text-white/45 truncate">{group.blurb}</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {group.cards.map(card => (
              <Link
                key      ={card.href}
                href     ={card.href}
                className="group relative block rounded-xl bg-linear-to-b from-[#141416] to-[#0d0d0f] p-4 ring-1 ring-white/8 shadow-[0_1px_0.5px_#ffffff10_inset,0_8px_16px_-12px_#00000080] hover:ring-white/16 hover:translate-y-[-1px] transition-all overflow-hidden"
              >
                <div className="flex items-start gap-3">
                  <div className={`flex size-9 shrink-0 items-center justify-center rounded-lg bg-linear-to-b ${card.accent_grad} shadow-[0_0.5px_0_#ffffff35,0_2px_4px_#00000090_inset] ring-1 ${card.accent_ring}`}>
                    <card.icon size={16} color={card.accent_text} weight="Bold" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-0.5">
                      <h3 className="text-[14px] font-medium text-white tracking-tight truncate">
                        {card.title}
                      </h3>
                      {card.status && (
                        <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded ring-1 shrink-0 ${__STATUS_BADGE[card.status].cls}`}>
                          {__STATUS_BADGE[card.status].label}
                        </span>
                      )}
                    </div>
                    <p className="text-[10.5px] text-white/40 font-mono mb-2 truncate">
                      {card.subtitle}
                    </p>
                    <p className="text-[12.5px] leading-relaxed text-white/65">
                      {card.description}
                    </p>
                  </div>
                </div>
                <AltArrowRight
                  size      ={12}
                  color     ="rgba(255,255,255,0.25)"
                  weight    ="Bold"
                  className ="absolute right-3 top-3 group-hover:translate-x-0.5 group-hover:text-white/60 transition-all"
                />
              </Link>
            ))}
          </div>
        </section>
      ))}

      {/* !!! FOOTER !!! */}
      <footer className="mt-14 pt-6 border-t border-white/5 flex flex-wrap items-center justify-between gap-3 text-[11px] text-white/35">
        <p>
          Source of truth:{' '}
          <code className="font-mono bg-white/[0.04] px-1.5 py-0.5 rounded text-white/55">docs/reward-system-architecture.md</code>
        </p>
        <p>
          Supabase project <code className="font-mono bg-white/[0.04] px-1.5 py-0.5 rounded text-white/55">ATOMICALS</code> · self-hosted Redis · CF Free
        </p>
      </footer>

    </div>
  )

}
